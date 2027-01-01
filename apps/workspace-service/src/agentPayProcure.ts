import { createHash, randomUUID } from 'node:crypto'
import type { Context } from 'hono'
import type postgres from 'postgres'
import type { z } from 'zod'
import {
  canCallerAccessDelegate,
  canonicalChallenge,
  CHALLENGE_TTL_MS,
  computePayloadHash,
  decodeJsonb,
  evaluateDelegatePolicy,
  exitCodeForOverall,
  mapProcurement,
  MPP_COMPAT_HEADER,
  parsePaymentProofHeader,
  procureRequestSchema,
  resolveAssetSymbol,
  toIso,
  X402_PROTOCOL,
  type AgentPayRouteOptions,
  type DelegateRow,
  type paymentProofSchema,
  type ProcurementRow,
  type ReviewReportEnvelope,
  type SmartAccountRow,
  type SqlLike,
  type X402Challenge,
} from './agentPayPolicy.ts'
import { authenticateCaller, computeSpend, defaultVerifyDeliverable } from './agentPayVerify.ts'

async function verifyFallbackOrderBinding(
  tx: SqlLike,
  networkId: string,
  nativeSac: string | undefined,
  proof: z.infer<typeof paymentProofSchema>,
  challenged: X402Challenge,
  smartAccount: string,
  ownerWallet: string | null,
): Promise<boolean> {
  // Production fallback: require BOTH an available receipt bundle AND a matching
  // verified license_orders record bound to challenge orderDigest, asset, amountUnits, payee, and payer.
  const observed = await tx<{ hash: string }[]>`
    select hash from receipt_jobs
    where profile = ${proof.profile} and hash = ${proof.txHash} and state = 'available'
  `
  const matchedOrders = await tx<{
    order_id: string
    payer_wallet: string
    order_digest: string
    settlement_asset: string | null
    total_stroops: string
    item_payouts: unknown
  }[]>`
    select order_id, payer_wallet, order_digest, settlement_asset, total_stroops, item_payouts
    from license_orders
    where network_id = ${networkId}
      and tx_hash = ${proof.txHash}
      and order_id = ${proof.orderId}
  `
  const ord = matchedOrders[0]
  const orderAsset = ord?.settlement_asset ?? nativeSac ?? null
  const payouts = ord && Array.isArray(ord.item_payouts) ? (ord.item_payouts as Array<Record<string, unknown>>) : []
  const paysChallengedPayee = payouts.some(
    (item) => item && typeof item === 'object' && (item.payee === challenged.payee || item.recipient === challenged.payee),
  )
  const matchesPayer = Boolean(
    ord && (ord.payer_wallet === smartAccount || (ownerWallet && ord.payer_wallet === ownerWallet)),
  )
  return Boolean(
    observed.length > 0 &&
    ord &&
    orderAsset !== null &&
    orderAsset === challenged.asset &&
    ord.order_digest === challenged.orderDigest &&
    ord.total_stroops === challenged.amountUnits &&
    paysChallengedPayee &&
    matchesPayer,
  )
}

function replayExistingProcurement(
  existing: ProcurementRow,
  proofHeader: string | undefined,
  asset: string,
  assetSymbols?: Readonly<Record<string, 'XLM' | 'USDC'>>,
) {
  if (existing.state === 'verifying') {
    return { status: 202 as const, body: { ...mapProcurement(existing, assetSymbols), idempotentReplay: true } }
  }
  if (existing.state === 'approved') {
    return {
      status: 200 as const,
      body: { ...mapProcurement(existing, assetSymbols), overall: 'pass', exitCode: 0, idempotentReplay: true },
    }
  }
  if (existing.state === 'quarantined') {
    return {
      status: 422 as const,
      body: {
        ...mapProcurement(existing, assetSymbols),
        overall: existing.verification_overall ?? 'unknown',
        exitCode: exitCodeForOverall(existing.verification_overall ?? 'unknown'),
        idempotentReplay: true,
      },
    }
  }
  if (existing.state === 'awaiting_human') {
    return {
      status: 409 as const,
      body: {
        code: 'HUMAN_APPROVAL_REQUIRED',
        reason: existing.escalation_reason,
        ...mapProcurement(existing, assetSymbols),
        idempotentReplay: true,
      },
    }
  }
  if (existing.state === 'refused') {
    return { status: 409 as const, body: { error: 'PROCUREMENT_REFUSED', ...mapProcurement(existing, assetSymbols) } }
  }
  const existingChallenge = decodeJsonb<X402Challenge>(existing.challenge_json)
  if (!proofHeader && existing.state === 'challenged' && existingChallenge) {
    return {
      status: 402 as const,
      challengeHeader: canonicalChallenge(existingChallenge),
      body: {
        procurementId: existing.procurement_id,
        state: 'challenged',
        protocol: X402_PROTOCOL,
        challenge: existingChallenge,
        challengeDigest: existing.challenge_digest,
        assetSymbol: resolveAssetSymbol(asset, assetSymbols),
        idempotentReplay: true,
      },
    }
  }
  return null
}

type AccountAndDelegateRow = SmartAccountRow & {
  d_id: string | null
  d_smart_account: string | null
  d_delegate_pubkey: string | null
  d_role: DelegateRow['role'] | null
  d_max_per_order: string | null
  d_budget_cap: string | null
  d_required_rights_mask: number | null
  d_human_approval_required_for_private: boolean | null
  d_expires_at: Date | string | null
  d_revoked_at: Date | string | null
  d_paused_at: Date | string | null
}

async function fetchAccountAndDelegate(
  sql: SqlLike,
  networkId: string,
  smartAccount: string,
  delegateId: string,
): Promise<{ account: SmartAccountRow | null; delegate: DelegateRow | null }> {
  const [row] = await sql<AccountAndDelegateRow[]>`
    select
      sa.contract_id, sa.network_id, sa.owner_wallet, sa.asset, sa.budget_cap, sa.max_per_order, sa.expires_at, sa.status,
      d.id as d_id, d.smart_account as d_smart_account, d.delegate_pubkey as d_delegate_pubkey,
      d.role as d_role, d.max_per_order as d_max_per_order, d.budget_cap as d_budget_cap,
      d.required_rights_mask as d_required_rights_mask,
      d.human_approval_required_for_private as d_human_approval_required_for_private,
      d.expires_at as d_expires_at, d.revoked_at as d_revoked_at, d.paused_at as d_paused_at
    from campaign_smart_accounts sa
    left join smart_account_delegates d
      on d.id = ${delegateId} and d.smart_account = sa.contract_id
    where sa.network_id = ${networkId} and sa.contract_id = ${smartAccount}
  `
  if (!row) return { account: null, delegate: null }
  const account: SmartAccountRow = {
    contract_id: row.contract_id,
    network_id: row.network_id,
    owner_wallet: row.owner_wallet,
    asset: row.asset,
    budget_cap: row.budget_cap,
    max_per_order: row.max_per_order,
    expires_at: row.expires_at,
    status: row.status,
  }
  const delegate: DelegateRow | null = row.d_id
    ? {
        id: row.d_id,
        smart_account: row.d_smart_account!,
        delegate_pubkey: row.d_delegate_pubkey!,
        role: row.d_role!,
        max_per_order: row.d_max_per_order!,
        budget_cap: row.d_budget_cap!,
        required_rights_mask: row.d_required_rights_mask!,
        human_approval_required_for_private: row.d_human_approval_required_for_private!,
        expires_at: row.d_expires_at!,
        revoked_at: row.d_revoked_at,
        paused_at: row.d_paused_at,
      }
    : null
  return { account, delegate }
}

export async function handleProcure(
  c: Context,
  sql: postgres.Sql,
  options: AgentPayRouteOptions,
) {
  const { scope, checkoutContract, assetSymbols, nativeSac } = options
  const body = await c.req.json().catch(() => null)
  const parsed = procureRequestSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid procurement request payload' }, 400)
  }
  const req = parsed.data
  if (req.networkId && req.networkId !== scope.networkId) {
    return c.json({ error: 'NETWORK_MISMATCH', message: 'Request network does not match this environment.' }, 403)
  }
  const proofHeader = c.req.header('X-Payment-Proof')
  const payloadHash = computePayloadHash(req)
  const caller = await authenticateCaller(c, sql, scope, 'agent_procure', {
    resourceId: `${req.smartAccount}:${req.delegateId}:${req.idempotencyKey}`,
    payloadDigest: payloadHash,
  })
  if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)

  if (req.items && !proofHeader) {
    const lines = req.items
    const grants = lines.map(line => options.v4SaCatalog?.findById(line.source)?.grant)
    if (lines[0]!.payee !== req.payee || new Set(lines.map(l => l.source)).size !== lines.length ||
        lines.reduce((sum, line) => sum + BigInt(line.price), 0n) !== BigInt(req.amountUnits) ||
        lines.some((line, i) => grants[i]?.payee !== line.payee || grants[i]?.minPrice !== line.price || grants[i]?.asset !== req.asset) ||
        grants.reduce((mask, g) => mask & (g?.allowedFlags ?? 0), 1023) !== req.requiredRightsMask)
      return c.json({ error: 'Catalog terms changed. Refresh the mix before paying.' }, 409)
  }

  let preParsedProof: z.infer<typeof paymentProofSchema> | null = null
  if (proofHeader && options.verifySettlementProof) {
    preParsedProof = parsePaymentProofHeader(proofHeader)
    if (!preParsedProof) {
      return c.json({ error: 'INVALID_PAYMENT_PROOF', message: 'Malformed X-Payment-Proof header.' }, 400)
    }
  }

  // Pre-fetch all DB metadata and external RPC checks OUTSIDE the Postgres transaction and advisory lock.
  const [{ account: preAccount, delegate: preDelegate }, preExistingRows] = await Promise.all([
    fetchAccountAndDelegate(sql, scope.networkId, req.smartAccount, req.delegateId),
    proofHeader && options.verifySettlementProof
      ? sql<{ state: string; challenge_json: X402Challenge | string | null }[]>`
          select state, challenge_json from agent_procurements
          where network_id = ${scope.networkId} and idempotency_key = ${req.idempotencyKey}
        `
      : Promise.resolve([] as { state: string; challenge_json: X402Challenge | string | null }[]),
  ])
  if (!preAccount) return c.json({ error: 'SMART_ACCOUNT_NOT_FOUND' }, 404)
  if (!preDelegate) return c.json({ error: 'DELEGATE_NOT_FOUND' }, 404)
  if (!canCallerAccessDelegate(preAccount, preDelegate, caller)) {
    return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized to spend from this delegate.' }, 403)
  }
  if (preAccount.asset !== req.asset) {
    return c.json({ error: 'ASSET_MISMATCH', message: 'Asset does not match campaign smart account asset.' }, 400)
  }

  const preExisting = preExistingRows[0]
  const preChallenge = decodeJsonb<X402Challenge>(preExisting?.challenge_json)
  const shouldVerifyHook = Boolean(
    proofHeader &&
    options.verifySettlementProof &&
    preParsedProof &&
    preExisting &&
    preExisting.state === 'challenged' &&
    preChallenge,
  )
  if (shouldVerifyHook && preParsedProof!.profile !== preChallenge!.epoch) {
    return c.json({ error: 'PROFILE_MISMATCH', message: 'Payment proof profile does not match challenge epoch.' }, 403)
  }

  const shouldReadChain = Boolean(
    options.readChainCounters &&
    (!proofHeader || shouldVerifyHook || !options.verifySettlementProof),
  )
  const [chain, preVerifiedHook] = await Promise.all([
    shouldReadChain
      ? options.readChainCounters!(req.smartAccount, req.asset, preDelegate.delegate_pubkey)
      : Promise.resolve(undefined),
    shouldVerifyHook
      ? options.verifySettlementProof!(
          preParsedProof!,
          preChallenge!,
          req.smartAccount,
          preDelegate.delegate_pubkey,
        )
      : Promise.resolve(null),
  ])
  if (!proofHeader && options.readChainCounters && !chain)
    return c.json({ error: 'BUDGET_UNAVAILABLE', message: 'Cannot confirm Stellar spending. Refresh before paying.' }, 503)
  const onChainDelegateActive = chain?.active ?? true

  // Serialize only fast in-DB checks, cap enforcement, challenge creation, and settlement binding.
  const txResult = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`${scope.networkId}:${req.smartAccount}`}))`

    const { account, delegate } = await fetchAccountAndDelegate(
      tx,
      scope.networkId,
      req.smartAccount,
      req.delegateId,
    )
    if (!account) return { status: 404 as const, body: { error: 'SMART_ACCOUNT_NOT_FOUND' } }
    if (!delegate) return { status: 404 as const, body: { error: 'DELEGATE_NOT_FOUND' } }
    if (!canCallerAccessDelegate(account, delegate, caller)) {
      return {
        status: 403 as const,
        body: { error: 'FORBIDDEN', message: 'Caller is not authorized to spend from this delegate.' },
      }
    }
    if (account.asset !== req.asset) {
      return {
        status: 400 as const,
        body: { error: 'ASSET_MISMATCH', message: 'Asset does not match campaign smart account asset.' },
      }
    }

    const [existing] = await tx<ProcurementRow[]>`
      select * from agent_procurements
      where network_id = ${scope.networkId} and idempotency_key = ${req.idempotencyKey}
    `
    if (existing && existing.payload_hash && existing.payload_hash !== payloadHash) {
      return {
        status: 409 as const,
        body: {
          error: 'IDEMPOTENCY_CONFLICT',
          message: 'Idempotency key was already used with different procurement parameters.',
        },
      }
    }

    if (existing) {
      const replay = replayExistingProcurement(existing, proofHeader, req.asset, assetSymbols)
      if (replay) return replay
    }

    // A verified contract checkout has already spent the funds. Current limits
    // govern new authorizations, never the recording of an existing payment.
    const settledCheckout = preVerifiedHook?.ok && preVerifiedHook.kind === 'checkout_v4'
    const challenged = existing ? decodeJsonb<X402Challenge>(existing.challenge_json) : null
    if (proofHeader && (!existing || existing.state !== 'challenged' || !challenged)) {
      return {
        status: 400 as const,
        body: {
          error: 'CHALLENGE_REQUIRED',
          message: 'Request an HTTP 402 payment challenge before submitting X-Payment-Proof.',
        },
      }
    }
    if (proofHeader && existing && options.verifySettlementProof && !preVerifiedHook?.ok) {
      // Leave the challenge recoverable while the certificate is outstanding.
      if (options.getReceiptBundle && existing.expires_at && Date.parse(toIso(existing.expires_at)!) <= Date.now())
        return { status: 409 as const, body: { error: 'CERTIFICATE_REQUIRED', procurementId: existing.procurement_id } }
      return {
        status: 402 as const,
        body: { error: 'SETTLEMENT_UNVERIFIED', message: preVerifiedHook?.error ?? 'Settlement proof rejected.' },
      }
    }
    if (proofHeader && !settledCheckout && options.readChainCounters && !chain)
      return { status: 503 as const, body: { error: 'BUDGET_UNAVAILABLE', message: 'Cannot confirm Stellar spending. Refresh before paying.' } }

    // A confirmed checkout is already reflected in the chain budget. Compare
    // the pre-order amount with local settlements before charging this row.
    const spend = await computeSpend(tx, scope.networkId, req.smartAccount, req.delegateId, chain ?? null,
      settledCheckout ? BigInt(req.amountUnits) : 0n)
    const policy = evaluateDelegatePolicy({
      accountStatus: account.status,
      accountExpiresAt: toIso(account.expires_at)!,
      accountBudgetCap: account.budget_cap,
      accountMaxPerOrder: account.max_per_order,
      delegateRole: delegate.role,
      delegateRevokedAt: toIso(delegate.revoked_at),
      onChainDelegateActive,
      delegatePausedAt: toIso(delegate.paused_at),
      delegateExpiresAt: toIso(delegate.expires_at)!,
      delegateBudgetCap: delegate.budget_cap,
      delegateMaxPerOrder: req.sessionMaxPerOrder && BigInt(req.sessionMaxPerOrder) < BigInt(delegate.max_per_order)
        ? req.sessionMaxPerOrder : delegate.max_per_order,
      delegateRequiredRightsMask: delegate.required_rights_mask | (req.sessionRequiredRightsMask ?? 0),
      humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
      ...spend,
      requestedAmountUnits: req.amountUnits,
      requestedRightsMask: req.requiredRightsMask,
      privateOffer: req.privateOffer,
      rightsEscalation: req.rightsEscalation,
    })

    if (!policy.allowed && !settledCheckout) {
      const procurementId = existing?.procurement_id ?? randomUUID()
      const challengeDigest =
        existing?.challenge_digest ??
        createHash('sha256')
          .update(`${req.idempotencyKey}:${req.orderDigest}:${policy.reason}`)
          .digest('hex')
      const nowIso = new Date().toISOString()
      if (!existing) {
        await tx`
          insert into agent_procurements (
            procurement_id, network_id, smart_account, delegate_id, idempotency_key,
            challenge_digest, payload_hash, state, stem_id, asset, amount_units, payee,
            required_rights_mask, private_offer, escalation_reason, resolution_note, review_items, updated_at
          ) values (
            ${procurementId}, ${scope.networkId}, ${req.smartAccount}, ${req.delegateId},
            ${req.idempotencyKey}, ${challengeDigest}, ${payloadHash}, 'awaiting_human', ${req.stemId},
            ${req.asset}, ${req.amountUnits}, ${req.payee}, ${req.requiredRightsMask},
            ${req.privateOffer}, ${policy.reason}, ${req.escalationNote ?? policy.message},
            ${req.items ? JSON.stringify(req.items) : null}::text::jsonb, ${nowIso}
          )
        `
      } else {
        await tx`
          update agent_procurements
          set state = 'awaiting_human', escalation_reason = ${policy.reason},
              resolution_note = ${req.escalationNote ?? policy.message}, updated_at = ${nowIso}
          where network_id = ${scope.networkId} and procurement_id = ${procurementId}
        `
      }
      return {
        status: 409 as const,
        body: {
          code: 'HUMAN_APPROVAL_REQUIRED',
          reason: policy.reason,
          message: policy.message,
          procurementId,
          state: 'awaiting_human',
          stemId: req.stemId,
          asset: req.asset,
          assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
          amountUnits: req.amountUnits,
          payee: req.payee,
          requiredRightsMask: req.requiredRightsMask,
          privateOffer: req.privateOffer,
          remainingCapUnits: policy.remainingCapUnits,
          effectiveCapUnits: policy.effectiveCapUnits,
          effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
          zeroSpend: true,
        },
      }
    }

    if (!proofHeader && req.items) {
      const prior = await tx<{
        procurement_id: string
        state: ProcurementRow['state']
        tx_hash: string | null
        expires_at: Date | string | null
        challenge_json: X402Challenge | string | null
        stem_id: string | null
      }[]>`
        select procurement_id, state, tx_hash, expires_at, challenge_json, stem_id
        from agent_procurements
        where network_id=${scope.networkId} and smart_account=${req.smartAccount}
          and (tx_hash is not null or (state='challenged' and expires_at>now()))
        order by (tx_hash is not null) desc, created_at desc
      `
      const matchedPrior = prior.find(row => {
        const old = decodeJsonb<X402Challenge>(row.challenge_json)
        return req.items!.some(line => old?.items
          ? old.items.some(previous => previous.source === line.source)
          : options.v4SaCatalog?.findById(line.source)?.title === row.stem_id)
      })
      if (matchedPrior) {
        if (matchedPrior.tx_hash !== null) {
          return {
            status: 409 as const,
            body: {
              code: 'ALREADY_PURCHASED',
              procurementId: matchedPrior.procurement_id,
              error: 'A recording was already purchased. Check Library before paying again.',
            },
          }
        }
        return {
          status: 409 as const,
          body: {
            code: 'PENDING_CHECKOUT',
            procurementId: matchedPrior.procurement_id,
            stemId: matchedPrior.stem_id,
            expiresAt: toIso(matchedPrior.expires_at),
            error: 'An unpaid checkout for one of these recordings is still open. Cancel it in Library or Campaigns before paying again.',
          },
        }
      }
    }
    if (!proofHeader || !existing || !challenged) {
      const procurementId = randomUUID()
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString()
      const challenge: X402Challenge = {
        networkId: scope.networkId,
        epoch: options.v4SaEpoch ?? scope.epoch,
        checkout: checkoutContract,
        asset: req.asset,
        amountUnits: req.amountUnits,
        payee: req.payee,
        requiredRightsMask: req.requiredRightsMask,
        orderDigest: req.orderDigest,
        ...(req.items && { items: req.items }),
        expiresAt,
        idempotencyKey: req.idempotencyKey,
      }
      const canonical = canonicalChallenge(challenge)
      const challengeDigest = createHash('sha256').update(canonical).digest('hex')
      await tx`
        insert into agent_procurements (
          procurement_id, network_id, smart_account, delegate_id, idempotency_key,
          challenge_digest, payload_hash, state, stem_id, asset, amount_units, payee,
          required_rights_mask, private_offer, challenge_json, expires_at
        ) values (
          ${procurementId}, ${scope.networkId}, ${req.smartAccount}, ${req.delegateId},
          ${req.idempotencyKey}, ${challengeDigest}, ${payloadHash}, 'challenged', ${req.stemId},
          ${req.asset}, ${req.amountUnits}, ${req.payee}, ${req.requiredRightsMask},
          ${req.privateOffer}, ${canonical}::text::jsonb, ${expiresAt}
        )
      `
      return {
        status: 402 as const,
        challengeHeader: canonical,
        body: {
          procurementId,
          state: 'challenged',
          protocol: X402_PROTOCOL,
          challenge,
          challengeDigest,
          assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
          remainingCapUnits: policy.remainingCapUnits,
          effectiveCapUnits: policy.effectiveCapUnits,
          effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
        },
      }
    }

    const proof = preParsedProof ?? parsePaymentProofHeader(proofHeader)
    if (!proof) {
      return {
        status: 400 as const,
        body: { error: 'INVALID_PAYMENT_PROOF', message: 'Malformed X-Payment-Proof header.' },
      }
    }
    if (proof.profile !== challenged.epoch) {
      return {
        status: 403 as const,
        body: { error: 'PROFILE_MISMATCH', message: 'Payment proof profile does not match challenge epoch.' },
      }
    }
    if (existing.expires_at && Date.parse(toIso(existing.expires_at)!) <= Date.now() &&
        !(preVerifiedHook?.ok && preVerifiedHook.certified)) {
      await tx`
        update agent_procurements
        set state = 'refused', resolution_note = 'Payment challenge expired before settlement', updated_at = ${new Date().toISOString()}
        where network_id = ${scope.networkId} and procurement_id = ${existing.procurement_id}
      `
      return { status: 410 as const, body: { error: 'CHALLENGE_EXPIRED', procurementId: existing.procurement_id } }
    }

    const dup = await tx<{ procurement_id: string }[]>`
      select procurement_id from agent_procurements
      where network_id = ${scope.networkId} and tx_hash = ${proof.txHash}
        and procurement_id <> ${existing.procurement_id}
    `
    if (dup.length > 0) {
      return {
        status: 409 as const,
        body: { error: 'DUPLICATE_TX_HASH', message: 'Transaction hash is already bound to another procurement.' },
      }
    }

    if (!options.verifySettlementProof) {
      const bindsChallenge = await verifyFallbackOrderBinding(
        tx,
        scope.networkId,
        nativeSac,
        proof,
        challenged,
        req.smartAccount,
        account.owner_wallet,
      )
      if (!bindsChallenge) {
        return {
          status: 402 as const,
          body: {
            error: 'SETTLEMENT_UNVERIFIED',
            message: 'Settlement transaction does not match an available receipt bound to this challenge.',
          },
        }
      }
    }

    const settledAt = new Date().toISOString()
    await tx`
      update agent_procurements
      set state = 'verifying', tx_hash = ${proof.txHash}, settled_at = ${settledAt}, updated_at = ${settledAt}
      where network_id = ${scope.networkId} and procurement_id = ${existing.procurement_id}
    `

    return {
      proceedToVerify: true as const,
      procurementId: existing.procurement_id,
      challenge: challenged,
      txHash: proof.txHash,
      remainingBefore: policy.remainingCapUnits,
      effectiveCapUnits: policy.effectiveCapUnits,
    }
  })

  if (!('proceedToVerify' in txResult) || !txResult.proceedToVerify) {
    if ('challengeHeader' in txResult && txResult.challengeHeader) {
      c.header('X-Payment-Protocol', X402_PROTOCOL)
      c.header('X-Payment-MPP', MPP_COMPAT_HEADER)
      c.header('X-Payment-Challenge', txResult.challengeHeader)
    }
    return c.json(txResult.body ?? { error: 'INTERNAL_ERROR' }, txResult.status ?? 500)
  }

  return finalizeProcureVerification(c, sql, options, req, preVerifiedHook?.kind, txResult)
}

async function finalizeProcureVerification(
  c: Context,
  sql: postgres.Sql,
  options: AgentPayRouteOptions,
  req: z.infer<typeof procureRequestSchema>,
  hookKind: 'checkout_v4' | undefined,
  txResult: {
    procurementId: string
    challenge: X402Challenge
    txHash: string
    remainingBefore: string
    effectiveCapUnits: string
  },
) {
  const { scope, assetSymbols } = options
  const { challenge, procurementId, remainingBefore, txHash, effectiveCapUnits } = txResult
  const remainingAfter =
    BigInt(remainingBefore) > BigInt(req.amountUnits)
      ? BigInt(remainingBefore) - BigInt(req.amountUnits)
      : 0n

  // When a real v4-sa checkout_v4 transaction settles without pre-attached WAV/receipt
  // bytes, register it with the real SCP receipt collector and enter honest `verifying`
  // state until the Testnet History Archive checkpoint lands (never fake approval).
  if (
    !req.deliverable &&
    hookKind === 'checkout_v4' &&
    options.registerReceipt &&
    options.getReceiptBundle &&
    options.verifyDeliverableFromReceipt
  ) {
    const reg = await options.registerReceipt(txHash).catch(() => ({ state: 'pending_rpc' }))
    const receipt =
      reg.state === 'available'
        ? await options.getReceiptBundle(txHash).catch(() => ({
            state: reg.state,
            bundle: undefined as Buffer | undefined,
            ledger: undefined as number | undefined,
          }))
        : { state: reg.state, bundle: undefined as Buffer | undefined, ledger: undefined as number | undefined }
    if (receipt.state !== 'available' || !receipt.bundle) {
      return c.json(
        {
          procurementId,
          state: 'verifying',
          receiptState: receipt.state,
          txHash,
          stemId: req.stemId,
          asset: req.asset,
          assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
          amountUnits: req.amountUnits,
          remainingCapUnits: remainingAfter.toString(),
          effectiveCapUnits,
          message: 'Payment confirmed on Stellar Testnet. Finishing your final receipt (usually takes 1 to 5 minutes) — you can leave this page open and it will update automatically.',
        },
        202,
      )
    }
    const [acctMeta] = await sql<{ root_pubkey_hex: string; expires_at: Date | string; delegate_pubkey: string }[]>`
      select sa.root_pubkey_hex, sa.expires_at, d.delegate_pubkey
      from campaign_smart_accounts sa
      join smart_account_delegates d on d.smart_account = sa.contract_id
      where sa.contract_id = ${req.smartAccount} and d.id = ${req.delegateId}
    `
    if (acctMeta) {
      const receiptReview = await options.verifyDeliverableFromReceipt({
        txHash,
        orderId: challenge.orderDigest,
        bundle: receipt.bundle,
        ...(receipt.ledger ? { ledger: receipt.ledger } : {}),
        stemId: req.stemId,
        smartAccount: req.smartAccount,
        delegatePubkey: acctMeta.delegate_pubkey,
        rootPubkeyHex: acctMeta.root_pubkey_hex,
        accountExpiresAt: toIso(acctMeta.expires_at)!,
        challenge,
      })
      const ok = receiptReview.overall === 'pass' && receiptReview.exitCode === 0
      const nextState = ok ? 'approved' : 'quarantined'
      await sql`
        update agent_procurements
        set state = ${nextState}, verification_overall = ${receiptReview.overall},
            verification_report = ${JSON.stringify(receiptReview.raw)}::text::jsonb,
            updated_at = ${new Date().toISOString()}
        where network_id = ${scope.networkId} and procurement_id = ${procurementId}
      `
      return c.json(
        {
          procurementId,
          state: nextState,
          overall: receiptReview.overall,
          exitCode: receiptReview.exitCode,
          findings: receiptReview.findings,
          verificationReport: receiptReview.raw,
          txHash,
          stemId: req.stemId,
          asset: req.asset,
          assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
          amountUnits: req.amountUnits,
          remainingCapUnits: remainingAfter.toString(),
          effectiveCapUnits,
        },
        ok ? 200 : 422,
      )
    }
  }

  let reviewResult: ReviewReportEnvelope
  try {
    reviewResult = options.verifyDeliverable
      ? await options.verifyDeliverable(req.deliverable, challenge)
      : await defaultVerifyDeliverable(req.deliverable, challenge)
  } catch (err) {
    reviewResult = {
      overall: 'fail',
      exitCode: 1,
      findings: [
        {
          check: 'verifier',
          code: 'VERIFIER_ERROR',
          status: 'fail',
          detail: err instanceof Error ? err.message : 'Offline verifier rejected the deliverable.',
        },
      ],
      raw: {
        schema: 'stemproof/review/2',
        overall: 'fail',
        checks: [
          {
            check: 'verifier',
            code: 'VERIFIER_ERROR',
            status: 'fail',
            detail: err instanceof Error ? err.message : 'Offline verifier rejected the deliverable.',
          },
        ],
      },
    }
  }

  const approved = reviewResult.overall === 'pass' && reviewResult.exitCode === 0
  const finalState = approved ? 'approved' : 'quarantined'
  const finishedAt = new Date().toISOString()
  await sql`
    update agent_procurements
    set state = ${finalState},
        verification_overall = ${reviewResult.overall},
        verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
        updated_at = ${finishedAt}
    where network_id = ${scope.networkId} and procurement_id = ${procurementId}
  `

  return c.json(
    {
      procurementId,
      state: finalState,
      overall: reviewResult.overall,
      exitCode: reviewResult.exitCode,
      findings: reviewResult.findings,
      verificationReport: reviewResult.raw,
      txHash,
      stemId: req.stemId,
      asset: req.asset,
      assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
      amountUnits: req.amountUnits,
      remainingCapUnits: remainingAfter.toString(),
      effectiveCapUnits,
    },
    approved ? 200 : 422,
  )
}
