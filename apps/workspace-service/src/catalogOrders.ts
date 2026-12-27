import { createHash } from 'node:crypto'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { limits } from '../../../packages/protocolLimits.ts'
import { lookup } from '../../../packages/stellar/src/lookup.ts'
import type { Profile } from '../../../packages/stellar/src/network.ts'
import type { Purchase } from '../../../packages/stellar/src/types.ts'
import { logMetrics } from '../../receipt-service/src/logging.ts'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import { existingSettlement, matchesSettlement, orderStems, recordSettlement } from './catalogRepository.ts'
import {
  enrolledRecoveryPolicy,
  parseOptionalPage,
  setPageHeaders,
  uuid,
  validators,
} from './catalogTrust.ts'
import { authorization, encode, hash, hex, wallet } from './catalogValidation.ts'
import {
  checkOrderAgainstIntent,
  createIntentSchema,
  createOrGetIntent,
  formatIntent,
  markIntentVerified,
  reconcileExpiredIntent,
  transitionIntent,
  transitionIntentSchema,
  type CheckoutIntentRow,
} from './checkoutIntents.ts'

export function mountOrderAndIntentRoutes(
  app: Hono,
  sql: postgres.Sql,
  ctx: {
    deployment: Profile
    scope: ChallengeScope
    multi: boolean
    assets: boolean
    allowedAssets: readonly { contractId: string }[]
  },
) {
  const { deployment, scope, multi, assets, allowedAssets } = ctx
  const { checkout, epoch: profile, firstLedger, networkId, nativeSac } = deployment

  app.get('/api/v2/orders', async (c) => {
    const payer = wallet.parse(c.req.query('payer'))
    const page = parseOptionalPage((k) => c.req.query(k), 20)
    if (page) {
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})`
      const rows = await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at, o.settlement_asset, o.settlement_mode, o.verification_provenance, o.outer_tx_hash, o.inner_tx_hash from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id limit ${page.limit} offset ${page.offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), page.offset, rows.length)
      return c.json(rows)
    }
    return c.json(
      await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at, o.settlement_asset, o.settlement_mode, o.verification_provenance, o.outer_tx_hash, o.inner_tx_hash from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id`,
    )
  })

  function verifyBundleOnServer(p: Purchase, txHash: string, digest: string, bundle: Uint8Array): number {
    try {
      if (!bundle.length || bundle.length > limits.proof) throw Error('Invalid proof size')
      const verified = JSON.parse(
        wasm.verifyPublicSettlement(
          encode(p),
          profile,
          txHash,
          bundle,
          encode(enrolledRecoveryPolicy(deployment)),
          Buffer.from(validators),
          multi,
        ),
      ) as { ledger: number; txHash: string; orderDigest: string }
      if (
        verified.txHash !== txHash ||
        verified.orderDigest !== digest ||
        !Number.isInteger(verified.ledger) ||
        verified.ledger < firstLedger
      )
        throw Error('Invalid proof')
      return verified.ledger
    } catch (error) {
      logMetrics(profile, { verificationErrors: 1 })
      throw error
    }
  }

  async function loadHostedBundle(txHash: string): Promise<Uint8Array | null> {
    try {
      const rows = await sql<{ bundle: string | null }[]>`
        select bundle from receipt_jobs where profile=${profile} and hash=${txHash} and state='available'
      `
      const bundle = rows[0]?.bundle
      return typeof bundle === 'string' && bundle.length ? Buffer.from(bundle, 'utf8') : null
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42P01') return null
      throw error
    }
  }

  async function validateOrderStems(p: Purchase, stemIds: string[]): Promise<boolean> {
    if (p.networkId !== networkId || p.checkout !== checkout || p.nativeSac !== nativeSac) return false
    if (p.items.length < deployment.minLicenses || p.items.length > deployment.maxLicenses ||
        p.items.some(item => item.allowedFlags > deployment.allowedFlags || item.grantedFlags > deployment.grantedFlags) ||
        new Set(stemIds).size !== stemIds.length) return false
    const rows = await orderStems(sql, stemIds, checkout)
    // licenseOrderDigest verified the private signature over the payer, terms and
    // source. A settled grant remains recoverable without retaining the conversation.
    return !p.items.some((x, i) => {
      const row = rows.find((r) => r.id === stemIds[i])
      if (!row) return true
      if (assets !== !!p.asset || (row.settlement_asset ?? nativeSac) !== (p.asset ?? nativeSac) ||
          (row.payee_mux_id ?? null) !== (x.payeeMuxId ?? null) || (!(x.allowedFlags & 1024) ? (row.pq_key_id ?? null) !== (x.pqKeyId ?? null) : !!row.pq_key_id && !x.pqKeyId) ||
          (assets && (row.deployment_epoch !== profile || row.payee_wallet !== x.payee))) return true
      if (deployment.privateOffers && (x.allowedFlags & 1024)) {
        return (
          row.source_digest !== x.source ||
          row.musician_key !== x.musician ||
          row.payee_wallet !== x.payee ||
          x.payee === p.payer ||
          x.price !== x.minPrice ||
          x.grantedFlags !== (x.allowedFlags & 1023)
        )
      }
      return row.grant_signature !== x.grantSignature || row.source_digest !== x.source
    })
  }

  app.post('/api/v2/intents/list', bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = authorization.extend({ payer: wallet }).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid request' }, 400)
    const { payer, nonceId, signature } = parsed.data
    if (!await consumeVerifiedNonce(sql, {
      action: 'list_intents', resourceId: payer, wallet: payer, nonceId, signature,
    }, scope)) return c.json({ error: 'Authorization denied' }, 403)
    const rows = await sql<CheckoutIntentRow[]>`
      select * from checkout_intents
      where network_id=${networkId}
        and deployment_epoch=${profile}
        and payer=${payer}
      order by created_at desc
      limit 50
    `
    return c.json(rows.map(formatIntent))
  })

  app.post('/api/v2/intents', async (c) => {
    c.header('Cache-Control', 'no-store')
    const body = await c.req.json().catch(() => null)
    const parsed = createIntentSchema.and(authorization).safeParse(body)
    if (!parsed.success) return c.json({ error: 'Invalid intent' }, 400)
    const { nonceId, signature, ...input } = parsed.data
    if (!allowedAssets.some(a => a.contractId === input.settlementAsset))
      return c.json({ error: 'Unsupported settlement asset' }, 400)
    if (
      !(await consumeVerifiedNonce(
        sql,
        {
          action: 'checkout_intent',
          resourceId: input.idempotencyKey,
          ...(input.initialState === 'signing' && {
            payloadDigest: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
          }),
          wallet: input.payer,
          nonceId,
          signature,
        },
        scope,
      ))
    ) {
      return c.json({ error: 'Authorization denied' }, 403)
    }
    let result = await createOrGetIntent(sql, { networkId, epoch: profile }, input)
    if (result.status === 'active_conflict' && input.initialState === 'signing' &&
        await reconcileExpiredIntent(sql, networkId, input.payer)) {
      result = await createOrGetIntent(sql, { networkId, epoch: profile }, input)
    }
    if (result.status === 'active_conflict') {
      return c.json({ error: 'Active checkout exists', code: 'ACTIVE_INTENT_CONFLICT' }, 409)
    }
    if (result.status === 'order_conflict') {
      return c.json({ error: 'Order conflict', code: 'ORDER_CONFLICT' }, 409)
    }
    if (result.status !== 'created' && result.status !== 'existing') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    if (input.initialState === 'signing' && result.status !== 'created') {
      return c.json({ error: 'Reconcile the existing payment before signing again.' }, 409)
    }
    return c.json(formatIntent(result.intent), result.status === 'created' ? 201 : 200)
  })

  app.post('/api/v2/intents/:intentId/transition', async (c) => {
    c.header('Cache-Control', 'no-store')
    const intentId = c.req.param('intentId')
    if (!uuid.safeParse(intentId).success) return c.json({ error: 'Invalid intent' }, 400)
    const body = await c.req.json().catch(() => null)
    const parsed = transitionIntentSchema.and(z.strictObject({ payer: wallet })).and(authorization).safeParse(body)
    if (!parsed.success) return c.json({ error: 'Invalid intent transition' }, 400)
    const { nonceId, signature, payer, ...input } = parsed.data
    if (
      !(await consumeVerifiedNonce(
        sql,
        {
          action: 'checkout_intent',
          resourceId: intentId + '/' + input.state,
          wallet: payer,
          nonceId,
          signature,
        },
        scope,
      ))
    ) {
      return c.json({ error: 'Authorization denied' }, 403)
    }
    const result = await transitionIntent(sql, { networkId, epoch: profile }, intentId, payer, input)
    if (result.status === 'not_found') return c.json({ error: 'Intent not found' }, 404)
    if (result.status === 'invalid_transition') {
      return c.json({ error: 'Invalid intent state transition', code: 'INVALID_TRANSITION' }, 409)
    }
    if (result.status === 'hash_conflict') {
      return c.json({ error: 'Transaction hash mismatch', code: 'HASH_CONFLICT' }, 409)
    }
    if (result.status !== 'updated') {
      return c.json({ error: 'Invalid intent state transition' }, 409)
    }
    return c.json(formatIntent(result.intent))
  })

  app.post('/api/v2/orders', async (c) => {
    let p: Purchase, digest: string, txHash: string, stemIds: string[]
    try {
      const body = JSON.parse(wasm.strictJson(new Uint8Array(await c.req.arrayBuffer())))
      p = body.purchase
      digest = hex(multi ? wasm.licenseOrderDigest(encode(p)) : wasm.orderDigest(encode(p)))
      txHash = hash.parse(body.txHash)
      stemIds = uuid.array().length(p.items.length).parse(body.stemIds)
    } catch {
      return c.json({ error: 'Invalid order' }, 400)
    }
    if (!await validateOrderStems(p, stemIds)) {
      return c.json({ error: 'Wrong stems' }, 400)
    }
    const intentCheck = await checkOrderAgainstIntent(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      digest,
      txHash,
      stemIds,
    })
    if (intentCheck.matched && intentCheck.conflict) {
      return c.json({ error: 'Order conflict' }, 409)
    }
    const existing = await existingSettlement(sql, p, txHash)
    if (existing.length > 0) {
      if (existing.length === 1 && matchesSettlement(existing[0]!, p, stemIds, digest, txHash)) {
        await markIntentVerified(sql, {
          networkId,
          epoch: profile,
          payer: p.payer,
          orderId: p.orderId,
          txHash,
          ledger: Number(existing[0]!.ledger),
        })
        return c.json({ txHash, ledger: Number(existing[0]!.ledger) })
      }
      return c.json({ error: 'Order conflict' }, 409)
    }
    let verifiedLedger: number | undefined
    const result = await lookup({ purchase: p, profile }, txHash, digest)
    if (result?.stage === 'failed') {
      return c.json({ error: 'Transaction failed' }, 409)
    }
    if (result?.stage === 'confirmed' && result.ledger) {
      verifiedLedger = result.ledger
    } else {
      const bundle = await loadHostedBundle(txHash)
      if (bundle) {
        try {
          verifiedLedger = verifyBundleOnServer(p, txHash, digest, bundle)
        } catch {
          return c.json({ error: 'Settlement unconfirmed' }, 409)
        }
      }
    }
    if (!verifiedLedger) {
      return c.json({ error: 'Settlement unconfirmed' }, 409)
    }
    const saved = await recordSettlement(sql, p, stemIds, digest, txHash, verifiedLedger, result?.stage === 'confirmed' ? 'rpc_provisional' : 'archive_verified', result?.innerTxHash)
    if (saved.status === 'conflict') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    await markIntentVerified(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      txHash,
      ledger: saved.ledger,
    })
    return c.json({ txHash, ledger: saved.ledger })
  })

  app.post('/api/v2/orders/recover', async (c) => {
    let p: Purchase, digest: string, txHash: string, stemIds: string[], proofBytes: Uint8Array
    try {
      const data = await c.req.formData()
      const meta = data.get('metadata')
      const proof = data.get('proof')
      if (typeof meta !== 'string' || Buffer.byteLength(meta, 'utf8') > 256 * 1024 || !(proof instanceof File)) {
        throw Error('Invalid recovery form')
      }
      if (proof.size <= 0 || proof.size > limits.proof) {
        return c.json({ error: 'Recovery payload exceeds limit' }, 413)
      }
      const body = JSON.parse(wasm.strictJson(Buffer.from(meta, 'utf8')))
      p = body.purchase
      digest = hex(multi ? wasm.licenseOrderDigest(encode(p)) : wasm.orderDigest(encode(p)))
      txHash = hash.parse(body.txHash)
      stemIds = uuid.array().length(p.items.length).parse(body.stemIds)
      proofBytes = new Uint8Array(await proof.arrayBuffer())
      if (!proofBytes.length || proofBytes.length > limits.proof) {
        return c.json({ error: 'Recovery payload exceeds limit' }, 413)
      }
    } catch {
      return c.json({ error: 'Invalid order' }, 400)
    }
    if (!await validateOrderStems(p, stemIds)) {
      return c.json({ error: 'Wrong stems' }, 400)
    }
    const intentCheck = await checkOrderAgainstIntent(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      digest,
      txHash,
      stemIds,
    })
    if (intentCheck.matched && intentCheck.conflict) {
      return c.json({ error: 'Order conflict' }, 409)
    }
    let verifiedLedger: number
    try {
      verifiedLedger = verifyBundleOnServer(p, txHash, digest, proofBytes)
    } catch {
      return c.json({ error: 'Invalid proof' }, 409)
    }
    const existing = await existingSettlement(sql, p, txHash)
    if (existing.length > 0) {
      if (existing.length === 1 && matchesSettlement(existing[0]!, p, stemIds, digest, txHash, verifiedLedger)) {
        await markIntentVerified(sql, {
          networkId,
          epoch: profile,
          payer: p.payer,
          orderId: p.orderId,
          txHash,
          ledger: Number(existing[0]!.ledger),
        })
        return c.json({ txHash, ledger: Number(existing[0]!.ledger) })
      }
      return c.json({ error: 'Order conflict' }, 409)
    }
    const saved = await recordSettlement(sql, p, stemIds, digest, txHash, verifiedLedger)
    if (saved.status === 'conflict') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    await markIntentVerified(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      txHash,
      ledger: saved.ledger,
    })
    return c.json({ txHash, ledger: saved.ledger })
  })
}
