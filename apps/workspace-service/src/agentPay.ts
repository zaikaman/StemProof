import { agentLibrary, checkedOriginal, pendingAgentCheckouts } from './agentLibrary.ts'
import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import {
  canCallerAccessDelegate,
  canOwnerManage,
  decodeJsonb,
  decisionSchema,
  evaluateDelegatePolicy,
  hex64,
  mapProcurement,
  pauseSchema,
  resolveAssetSymbol,
  toIso,
  type AgentPayRouteOptions,
  type DelegateRow,
  type ProcurementRow,
  type ReviewReportEnvelope,
  type SmartAccountRow,
  type X402Challenge,
} from './agentPayPolicy.ts'
import { authenticateCaller, computeSpend } from './agentPayVerify.ts'
import { handleProcure } from './agentPayProcure.ts'

export {
  CHALLENGE_TTL_MS,
  evaluateDelegatePolicy,
  MPP_COMPAT_HEADER,
  X402_PROTOCOL,
  type AgentPayRouteOptions,
  type DelegatePolicyDecision,
  type DelegatePolicyInput,
  type EscalationReason,
  type ReviewReportEnvelope,
  type X402Challenge,
} from './agentPayPolicy.ts'
export {
  authenticateCaller,
  computeSpend,
  defaultVerifyDeliverable,
} from './agentPayVerify.ts'

export function agentPayRoutes(sql: postgres.Sql, options: AgentPayRouteOptions): Hono {
  const app = new Hono()
  const { scope, checkoutContract, assetSymbols } = options

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })

  app.get('/library', async c => {
    const wallet = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: 'library' })
    if (!wallet) return c.json({ error: 'AUTH_REQUIRED' }, 401)
    const pendingCheckouts = await pendingAgentCheckouts(sql, wallet, scope.networkId, assetSymbols)
    if (!options.v4SaCatalog || !options.v4SaEpoch) return c.json({ stems: [], pendingCheckouts })
    return c.json({
      stems: await agentLibrary(sql, wallet, scope.networkId, options.v4SaEpoch, options.v4SaCatalog),
      pendingCheckouts,
    })
  })

  app.get('/library/:id/:source', async c => {
    const { id, source } = c.req.param()
    if (!z.uuid().safeParse(id).success || !hex64.safeParse(source).success) return c.notFound()
    const wallet = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: id + ':' + source })
    if (!wallet) return c.json({ error: 'AUTH_REQUIRED' }, 401)
    if (!options.v4SaCatalog || !options.v4SaEpoch) return c.notFound()
    const stems = await agentLibrary(sql, wallet, scope.networkId, options.v4SaEpoch, options.v4SaCatalog, id)
    if (!stems.some(s => s.state === 'approved' && s.source === source && (s.flags & 2) !== 0)) return c.notFound()
    return c.body(checkedOriginal(options.v4SaCatalog, source), 200, { 'Content-Type': 'audio/wav' })
  })

  app.get('/offerings', async (c) => {
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: 'offerings' })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    return c.json({
      networkId: scope.networkId,
      checkoutContract,
      epoch: options.v4SaEpoch ?? scope.epoch,
      offerings: options.v4SaCatalog ? options.v4SaCatalog.offerings() : [],
    })
  })

  app.get('/budget/:smartAccount/:delegateId', async (c) => {
    const smartAccount = c.req.param('smartAccount')
    const delegateId = c.req.param('delegateId')
    if (!StrKey.isValidContract(smartAccount) || !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid smartAccount or delegateId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', {
      resourceId: `${smartAccount}:${delegateId}`,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [account] = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${smartAccount}
    `
    if (!account) return c.json({ error: 'Smart account not found' }, 404)
    const [delegate] = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
      from smart_account_delegates
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    if (!delegate) return c.json({ error: 'Delegate not found' }, 404)
    if (!canCallerAccessDelegate(account, delegate, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized for this smart account.' }, 403)
    }
    const chain = await options.readChainCounters?.(smartAccount, account.asset, delegate.delegate_pubkey)
    if (options.readChainCounters && !chain) return c.json({ error: 'BUDGET_UNAVAILABLE', message: 'Cannot refresh Stellar spending. Showing saved amounts.' }, 503)
    const spent = await computeSpend(sql, scope.networkId, smartAccount, delegateId, chain ?? null)
    const policy = evaluateDelegatePolicy({
      accountStatus: account.status,
      accountExpiresAt: toIso(account.expires_at)!,
      accountBudgetCap: account.budget_cap,
      accountMaxPerOrder: account.max_per_order,
      delegateRole: delegate.role,
      delegateRevokedAt: toIso(delegate.revoked_at),
      delegatePausedAt: toIso(delegate.paused_at),
      delegateExpiresAt: toIso(delegate.expires_at)!,
      delegateBudgetCap: delegate.budget_cap,
      delegateMaxPerOrder: delegate.max_per_order,
      delegateRequiredRightsMask: delegate.required_rights_mask,
      humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
      ...spent,
      requestedAmountUnits: '0',
      requestedRightsMask: delegate.required_rights_mask,
      privateOffer: false,
      rightsEscalation: false,
    })
    return c.json({
      smartAccount,
      delegateId,
      asset: account.asset,
      assetSymbol: resolveAssetSymbol(account.asset, assetSymbols),
      ...spent,
      remainingCapUnits: policy.remainingCapUnits,
      effectiveCapUnits: policy.effectiveCapUnits,
      effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
      requiredRightsMask: delegate.required_rights_mask,
      humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
      paused: Boolean(delegate.paused_at),
      pausedAt: toIso(delegate.paused_at),
      active: policy.allowed && (chain?.active ?? true),
      ...(policy.allowed ? {} : { inactiveReason: policy.reason }),
    })
  })

  app.post('/delegates/:smartAccount/:delegateId/pause', async (c) => {
    const smartAccount = c.req.param('smartAccount')
    const delegateId = c.req.param('delegateId')
    if (!StrKey.isValidContract(smartAccount) || !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid smartAccount or delegateId' }, 400)
    }
    const parsed = pauseSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid pause payload' }, 400)
    const payloadDigest = createHash('sha256')
      .update(`${smartAccount}:${delegateId}:${parsed.data.paused}`)
      .digest('hex')
    const caller = await authenticateCaller(c, sql, scope, 'agent_pause', {
      resourceId: `${smartAccount}:${delegateId}`,
      payloadDigest,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [account] = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${smartAccount}
    `
    if (!account) return c.json({ error: 'Smart account not found' }, 404)
    if (!canOwnerManage(account, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner may pause or resume this delegate.' }, 403)
    }
    const [delegate] = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
      from smart_account_delegates
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    if (!delegate) return c.json({ error: 'Delegate not found' }, 404)
    if (delegate.revoked_at) return c.json({ error: 'DELEGATE_REVOKED', message: 'Cannot resume a revoked delegate.' }, 409)
    const pausedAt = parsed.data.paused ? new Date().toISOString() : null
    await sql`
      update smart_account_delegates
      set paused_at = ${pausedAt}
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    return c.json({
      smartAccount,
      delegateId,
      paused: parsed.data.paused,
      pausedAt,
      active: !parsed.data.paused && Date.parse(toIso(delegate.expires_at)!) > Date.now(),
    })
  })

  app.get('/procurements', async (c) => {
    const smartAccount = c.req.query('smartAccount')
    const delegateId = c.req.query('delegateId')
    if (smartAccount !== undefined && !StrKey.isValidContract(smartAccount)) {
      return c.json({ error: 'Invalid smartAccount filter' }, 400)
    }
    if (delegateId !== undefined && !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid delegateId filter' }, 400)
    }
    const caller = await authenticateCaller(
      c,
      sql,
      scope,
      'agent_read',
      smartAccount ? { resourceId: smartAccount } : {},
    )
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    if (smartAccount) {
      const [account] = await sql<SmartAccountRow[]>`
        select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
        from campaign_smart_accounts
        where network_id = ${scope.networkId} and contract_id = ${smartAccount}
      `
      if (!account) return c.json({ error: 'Smart account not found' }, 404)
      if (!canOwnerManage(account, caller)) {
        return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized for this smart account.' }, 403)
      }
    }
    const rows =
      smartAccount && delegateId
        ? await sql<ProcurementRow[]>`
            select p.* from agent_procurements p
            join campaign_smart_accounts sa on sa.contract_id = p.smart_account
            where p.network_id = ${scope.networkId}
              and sa.owner_wallet = ${caller}
              and p.smart_account = ${smartAccount}
              and p.delegate_id = ${delegateId}
            order by p.created_at desc
            limit 100
          `
        : smartAccount
          ? await sql<ProcurementRow[]>`
              select p.* from agent_procurements p
              join campaign_smart_accounts sa on sa.contract_id = p.smart_account
              where p.network_id = ${scope.networkId}
                and sa.owner_wallet = ${caller}
                and p.smart_account = ${smartAccount}
              order by p.created_at desc
              limit 100
            `
          : await sql<ProcurementRow[]>`
              select p.* from agent_procurements p
              join campaign_smart_accounts sa on sa.contract_id = p.smart_account
              where p.network_id = ${scope.networkId}
                and sa.owner_wallet = ${caller}
              order by p.created_at desc
              limit 100
            `
    return c.json({
      networkId: scope.networkId,
      procurements: rows.map((r) => mapProcurement(r, assetSymbols)),
    })
  })

  app.get('/procurements/:procurementId', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: procurementId })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [row] = await sql<(ProcurementRow & { owner_wallet: string | null })[]>`
      select p.*, sa.owner_wallet
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!row) return c.json({ error: 'Procurement not found' }, 404)
    if (row.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller does not own this procurement.' }, 403)
    }
    return c.json(mapProcurement(row, assetSymbols))
  })

  app.post('/procurements/:procurementId/verify', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: procurementId })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [row] = await sql<(ProcurementRow & {
      owner_wallet: string | null
      root_pubkey_hex: string
      account_expires_at: Date | string
      delegate_pubkey: string
    })[]>`
      select p.*, sa.owner_wallet, sa.root_pubkey_hex, sa.expires_at as account_expires_at, d.delegate_pubkey
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      join smart_account_delegates d on d.id = p.delegate_id
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!row) return c.json({ error: 'Procurement not found' }, 404)
    if (row.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller does not own this procurement.' }, 403)
    }
    if (row.state === 'approved') {
      return c.json({ ...mapProcurement(row, assetSymbols), overall: 'pass', exitCode: 0 })
    }
    if (row.state === 'quarantined') return c.json(mapProcurement(row, assetSymbols), 422)
    if (row.state === 'refused') return c.json({ error: 'PROCUREMENT_REFUSED' }, 409)
    if (!row.tx_hash) {
      return c.json({ error: 'NO_SETTLEMENT_TX', message: 'Procurement has no settled transaction hash.' }, 409)
    }
    const challenge = decodeJsonb<X402Challenge>(row.challenge_json)
    if (!challenge || !options.getReceiptBundle || !options.verifyDeliverableFromReceipt) {
      return c.json({ error: 'RECEIPT_VERIFIER_UNAVAILABLE', message: 'Receipt verifier is not configured.' }, 503)
    }
    const receipt = await options.getReceiptBundle(row.tx_hash)
    if (receipt.state === 'blocked' || receipt.state === 'rejected') {
      const reviewResult: ReviewReportEnvelope = {
        overall: 'fail',
        exitCode: 1,
        findings: [{ check: 'settlement', code: 'RECEIPT_BLOCKED', status: 'fail', detail: receipt.reason ?? 'Receipt collector rejected the transaction.' }],
        raw: { schema: 'stemproof/review/2', overall: 'fail', checks: [{ check: 'settlement', code: 'RECEIPT_BLOCKED', status: 'fail', detail: receipt.reason ?? 'Receipt collector rejected the transaction.' }] },
      }
      await sql`
        update agent_procurements
        set state = 'quarantined', verification_overall = 'fail',
            verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
            updated_at = ${new Date().toISOString()}
        where network_id = ${scope.networkId} and procurement_id = ${procurementId}
      `
      return c.json({ ...mapProcurement(row, assetSymbols), state: 'quarantined', overall: 'fail', exitCode: 1, findings: reviewResult.findings, verificationReport: reviewResult.raw }, 422)
    }
    if (receipt.state !== 'available' || !receipt.bundle) {
      return c.json({
        procurementId,
        state: 'verifying',
        receiptState: receipt.state,
        txHash: row.tx_hash,
        message: 'Payment received on Stellar Testnet. Confirming your final receipt (usually takes 1 to 5 minutes). This page updates automatically.',
      }, 202)
    }
    const reviewResult = await options.verifyDeliverableFromReceipt({
      txHash: row.tx_hash,
      orderId: challenge.orderDigest,
      bundle: receipt.bundle,
      ...(receipt.ledger ? { ledger: receipt.ledger } : {}),
      stemId: row.stem_id ?? '',
      smartAccount: row.smart_account,
      delegatePubkey: row.delegate_pubkey,
      rootPubkeyHex: row.root_pubkey_hex,
      accountExpiresAt: toIso(row.account_expires_at)!,
      challenge,
    })
    const approved = reviewResult.overall === 'pass' && reviewResult.exitCode === 0
    const finalState = approved ? 'approved' : 'quarantined'
    await sql`
      update agent_procurements
      set state = ${finalState}, verification_overall = ${reviewResult.overall},
          verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
          updated_at = ${new Date().toISOString()}
      where network_id = ${scope.networkId} and procurement_id = ${procurementId}
    `
    return c.json({
      procurementId,
      state: finalState,
      overall: reviewResult.overall,
      exitCode: reviewResult.exitCode,
      findings: reviewResult.findings,
      verificationReport: reviewResult.raw,
      txHash: row.tx_hash,
      stemId: row.stem_id,
      asset: row.asset,
      assetSymbol: resolveAssetSymbol(row.asset, assetSymbols),
      amountUnits: row.amount_units,
    }, approved ? 200 : 422)
  })

  app.post('/procurements/:procurementId/decision', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const parsed = decisionSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: 'Invalid decision payload' }, 400)
    }
    const payloadDigest = createHash('sha256')
      .update(`${procurementId}:${parsed.data.decision}:${parsed.data.note ?? ''}`)
      .digest('hex')
    const caller = await authenticateCaller(c, sql, scope, 'agent_decision', {
      resourceId: procurementId,
      payloadDigest,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [preRow] = await sql<{ smart_account: string; owner_wallet: string | null }[]>`
      select p.smart_account, sa.owner_wallet
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!preRow) return c.json({ error: 'Procurement not found' }, 404)
    if (preRow.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner can decide on this procurement.' }, 403)
    }
    const note = parsed.data.note?.trim() || (
      parsed.data.decision === 'hold'
        ? 'Held in quarantine by operator'
        : parsed.data.decision === 'request_replacement'
          ? 'Replacement requested from musician'
          : 'Refused by operator'
    )
    const outcome = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`${scope.networkId}:${preRow.smart_account}`}))`
      const [row] = await tx<(ProcurementRow & { owner_wallet: string | null })[]>`
        select p.*, sa.owner_wallet
        from agent_procurements p
        join campaign_smart_accounts sa on sa.contract_id = p.smart_account
        where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
      `
      if (!row) return { status: 404 as const, body: { error: 'Procurement not found' } }
      if (row.owner_wallet !== caller) {
        return { status: 403 as const, body: { error: 'FORBIDDEN', message: 'Only the smart-account owner can decide on this procurement.' } }
      }
      if (!['quarantined', 'awaiting_human', 'challenged'].includes(row.state)) {
        return { status: 409 as const, body: { error: `Cannot record decision in state ${row.state}` } }
      }
      if (row.state === 'challenged' && row.tx_hash !== null) {
        return { status: 409 as const, body: { error: 'Cannot cancel a procurement with a settlement transaction.' } }
      }
      const nextState = parsed.data.decision === 'hold' && row.state === 'quarantined' ? 'quarantined' : 'refused'
      const nowIso = new Date().toISOString()
      // Preserve settled_at unchanged so settled spend remains counted against campaign cap.
      const updated = await tx<{ procurement_id: string }[]>`
        update agent_procurements
        set state = ${nextState}, resolution_note = ${note}, updated_at = ${nowIso}
        where network_id = ${scope.networkId}
          and procurement_id = ${procurementId}
          and state = ${row.state}
          and (state <> 'challenged' or tx_hash is null)
        returning procurement_id
      `
      if (updated.length === 0) {
        return { status: 409 as const, body: { error: 'Procurement state changed. Refresh before trying again.' } }
      }
      return {
        status: 200 as const,
        body: {
          procurementId,
          state: nextState,
          decision: parsed.data.decision,
          resolutionNote: note,
          updatedAt: nowIso,
        },
      }
    })
    return c.json(outcome.body, outcome.status)
  })

  app.post('/procure', (c) => handleProcure(c, sql, options))

  return app
}
