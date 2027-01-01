// @vitest-environment node
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { Account, FeeBumpTransaction, Keypair, Operation, rpc, StrKey, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { describe, expect, it, vi } from 'vitest'
import * as smartAccountTx from '../../../packages/stellar/src/smartAccountTx.ts'
import * as smartAccountWallet from '../../../packages/stellar/src/smartAccountWallet.ts'
import { invocationEvidence } from '../../../packages/stellar/src/reconstruct.ts'
import { createApi } from '../../receipt-service/src/api.ts'
import { Store } from '../../receipt-service/src/store.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountPqRoutes, workspace } from '../src/workspace.ts'
import { createV4SaCatalog } from '../src/catalogV4Sa.ts'
import { unwrapSettlementEnvelope, verifyAgentReceipt } from '../src/agentReceipt.ts'
import { ARRANGEMENT_V4_PQ, ARRANGEMENT_V4_SA } from '../../../packages/stellar/src/deployment.ts'
import { TESTNET_USDC } from '../../../packages/stellar/src/assets.ts'
import {
  agentPayRoutes,
  defaultVerifyDeliverable,
  evaluateDelegatePolicy,
  X402_PROTOCOL,
  type X402Challenge,
} from '../src/agentPay.ts'
import { checkPlannerPolicy, planRequest, turn } from '../src/planner.ts'
import { supervisor } from '../src/supervisor.ts'
import { mountAuthNonceRoutes } from '../src/authNonce.ts'
import { smartAccountRoutes } from '../src/smartAccounts.ts'
import { runAdditiveMigrations } from '../src/migrations/runner.ts'

function makeSql(pg: PGlite): postgres.Sql {
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.reduce((out, part, i) => out + '$' + i + part)
    return (await pg.query(statement, values)).rows
  }
  query.unsafe = (statement: string) => pg.exec(statement)
  query.file = (path: string) => pg.exec(readFileSync(path, 'utf8'))
  query.begin = (fn: (tx: postgres.Sql) => Promise<unknown>) =>
    pg.transaction((tx) => {
      const tQuery = async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const statement = strings.reduce((out, part, i) => out + '$' + i + part)
        return (await tx.query(statement, values)).rows
      }
      tQuery.unsafe = (statement: string) => tx.exec(statement)
      return fn(tQuery as unknown as postgres.Sql)
    })
  return query as unknown as postgres.Sql
}

async function setupDb() {
  const pg = new PGlite()
  const sql = makeSql(pg)
  await sql.file('apps/workspace-service/src/catalog-schema.sql')
  await sql.file('apps/workspace-service/src/marketplace-schema.sql')
  await runAdditiveMigrations(sql, { target: 'testnet' })
  // Ensure receipt_jobs exists for production settlement fallback test.
  await sql.unsafe(`
    create table if not exists receipt_jobs (
      profile text, hash text, state text not null, created bigint not null, due bigint not null,
      attempts int not null default 0, ledger int, reason text, lease uuid, expires bigint,
      capture text, bundle text, completed bigint, primary key(profile, hash)
    )
  `)
  return { pg, sql }
}

async function createSession(sql: postgres.Sql, wallet: string): Promise<string> {
  const token = randomBytes(32).toString('hex')
  const digest = createHash('sha256').update(token).digest('hex')
  await sql`insert into studio_workspaces(wallet) values (${wallet}) on conflict do nothing`
  await sql`insert into studio_sessions values (${digest}, ${wallet}, now() + interval '1 hour')`
  return token
}

async function seedAccountAndDelegate(
  sql: postgres.Sql,
  overrides: {
    account?: string
    delegate?: string
    campaign?: string
    ownerWallet?: string
    asset?: string
    budgetCap?: string
    maxPerOrder?: string
    delegateBudgetCap?: string
    delegateMaxPerOrder?: string
    requiredRightsMask?: number
    expiresAt?: string
    revokedAt?: string | null
    pausedAt?: string | null
    role?: 'editor' | 'supervisor_agent'
    status?: 'active' | 'expired' | 'revoked'
  } = {},
) {
  const ownerWallet = overrides.ownerWallet ?? Keypair.random().publicKey()
  const smartAccount = overrides.account ?? StrKey.encodeContract(createHash('sha256').update(randomUUID()).digest())
  const delegateId = randomUUID()
  const asset = overrides.asset ?? ARRANGEMENT_V4_PQ.nativeSac
  const payee = Keypair.random().publicKey()
  const future = overrides.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString()
  const rootPubkeyHex = '04' + 'ab'.repeat(64)
  const delegatePubkey = overrides.delegate ?? createHash('sha256').update(randomUUID()).digest('hex')
  await sql`
    insert into campaign_smart_accounts (
      contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
      asset, budget_cap, max_per_order, expires_at, status
    ) values (
      ${smartAccount}, ${ARRANGEMENT_V4_PQ.networkId}, ${ownerWallet}, ${overrides.campaign ?? '11'.repeat(32)}, 'cred-test',
      ${rootPubkeyHex}, ${asset}, ${overrides.budgetCap ?? '150000000'},
      ${overrides.maxPerOrder ?? '100000000'}, ${future}, ${overrides.status ?? 'active'}
    )
  `
  await sql`
    insert into smart_account_delegates (
      id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
      required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
    ) values (
      ${delegateId}, ${smartAccount}, ${delegatePubkey}, ${overrides.role ?? 'supervisor_agent'},
      ${overrides.delegateMaxPerOrder ?? '100000000'}, ${overrides.delegateBudgetCap ?? '150000000'},
      ${overrides.requiredRightsMask ?? 1}, true, ${future}, ${overrides.revokedAt ?? null}, ${overrides.pausedAt ?? null}
    )
  `
  const ownerToken = await createSession(sql, ownerWallet)
  return { ownerWallet, ownerToken, smartAccount, delegateId, asset, payee, delegatePubkey }
}

function encodeProof(txHash: string, profile = ARRANGEMENT_V4_PQ.epoch, orderId = '22'.repeat(32)) {
  return Buffer.from(JSON.stringify({ txHash, profile, orderId }), 'utf8').toString('base64')
}

describe('agentPayRoutes (hardened x402 / MPP procurement middleware)', () => {
  it('enforces authentication and ownership on every endpoint', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { smartAccount, delegateId, asset, payee, ownerToken } = await seedAccountAndDelegate(sql)
      const strangerWallet = Keypair.random().publicKey()
      const strangerToken = await createSession(sql, strangerWallet)
      const app = new Hono()
      app.route(
        '/api/v4/agent-pay',
        agentPayRoutes(sql, {
          scope: {
            origin: 'https://stemproof.vercel.app',
            networkId: ARRANGEMENT_V4_PQ.networkId,
            epoch: ARRANGEMENT_V4_PQ.epoch,
          },
          checkoutContract: ARRANGEMENT_V4_PQ.checkout,
          nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
          verifySettlementProof: async () => ({ ok: true }),
        }),
      )

      const payload = {
        smartAccount,
        delegateId,
        stemId: 'stem-auth',
        idempotencyKey: 'auth-1',
        asset,
        amountUnits: '10000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '33'.repeat(32),
      }

      // Unauthenticated -> 401 on all endpoints
      expect((await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`)).status).toBe(401)
      expect((await app.request('/api/v4/agent-pay/procurements')).status).toBe(401)
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })).status).toBe(401)
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: true }),
      })).status).toBe(401)

      // Stranger wallet -> 403 on owner routes & empty list on global procurements
      const sHeaders = { Authorization: `Bearer ${strangerToken}`, 'Content-Type': 'application/json' }
      expect((await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`, { headers: sHeaders })).status).toBe(403)
      expect((await app.request(`/api/v4/agent-pay/procurements?smartAccount=${smartAccount}`, { headers: sHeaders })).status).toBe(403)
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers: sHeaders, body: JSON.stringify(payload) })).status).toBe(403)
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST',
        headers: sHeaders,
        body: JSON.stringify({ paused: true }),
      })).status).toBe(403)
      const strangerList = await (await app.request('/api/v4/agent-pay/procurements', { headers: sHeaders })).json()
      expect(strangerList.procurements).toEqual([])

      // Owner succeeds
      const oHeaders = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      expect((await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`, { headers: oHeaders })).status).toBe(200)
    } finally {
      await pg.close()
    }
  }, 30000)

  it('emits HTTP 402, enforces idempotency conflicts, serializes concurrent spend, and blocks pause/resume server-side', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { smartAccount, delegateId, asset, payee, ownerToken } = await seedAccountAndDelegate(sql, {
        asset: TESTNET_USDC.contractId,
        budgetCap: '150000000',
        maxPerOrder: '100000000',
        delegateBudgetCap: '150000000',
        delegateMaxPerOrder: '100000000',
      })
      let settlementChecks = 0
      const app = new Hono()
      app.route(
        '/api/v4/agent-pay',
        agentPayRoutes(sql, {
          scope: {
            origin: 'https://stemproof.vercel.app',
            networkId: ARRANGEMENT_V4_PQ.networkId,
            epoch: ARRANGEMENT_V4_PQ.epoch,
          },
          checkoutContract: ARRANGEMENT_V4_PQ.checkout,
          nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
          verifySettlementProof: async () => {
            settlementChecks += 1
            return { ok: true }
          },
          verifyDeliverable: async () => ({
            overall: 'pass',
            exitCode: 0,
            findings: [{ check: 'audio', code: 'PCM_MATCH', status: 'pass', detail: 'Audio matches signed recipe.' }],
            raw: {
              schema: 'stemproof/review/2',
              overall: 'pass',
              checks: [{ check: 'audio', code: 'PCM_MATCH', status: 'pass', detail: 'Audio matches signed recipe.' }],
            },
          }),
        }),
      )
      const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      const payload = {
        smartAccount,
        delegateId,
        stemId: 'stem-drums-usdc',
        idempotencyKey: 'proc-usdc-1',
        asset,
        amountUnits: '100000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '33'.repeat(32),
      }

      for (const [reason, bounds] of [
        ['over_per_order_cap', { sessionMaxPerOrder: '50000000' }],
        ['rights_mask_mismatch', { sessionRequiredRightsMask: 3 }],
        ['private_offer', { privateOffer: true }],
        ['rights_escalation', { rightsEscalation: true }],
      ] as const) {
        const blocked = await app.request('/api/v4/agent-pay/procure', {
          method: 'POST', headers, body: JSON.stringify({ ...payload, ...bounds, idempotencyKey: reason }),
        })
        expect(blocked.status).toBe(409)
        expect(await blocked.json()).toMatchObject({ code: 'HUMAN_APPROVAL_REQUIRED', reason, zeroSpend: true })
      }
      expect(settlementChecks).toBe(0)

      // 1. 402 challenge with USDC symbol + valid idempotent replay header (no double-encoded jsonb)
      const res402 = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(payload) })
      expect(res402.status).toBe(402)
      expect(res402.headers.get('X-Payment-Protocol')).toBe(X402_PROTOCOL)
      expect((await res402.json()).assetSymbol).toBe('USDC')

      const replay402 = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(payload) })
      expect(replay402.status).toBe(402)
      const replayChallenge = JSON.parse(replay402.headers.get('X-Payment-Challenge') ?? '{}') as Record<string, unknown>
      expect(replayChallenge.networkId).toBe(ARRANGEMENT_V4_PQ.networkId)
      expect(replayChallenge.amountUnits).toBe('100000000')
      expect(replayChallenge.idempotencyKey).toBe('proc-usdc-1')
      expect((await replay402.json()).idempotentReplay).toBe(true)

      // 2. Mutated payload with same idempotencyKey -> 409 IDEMPOTENCY_CONFLICT
      const mutated = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...payload, amountUnits: '90000000' }),
      })
      expect(mutated.status).toBe(409)
      expect((await mutated.json()).error).toBe('IDEMPOTENCY_CONFLICT')

      // 3. Prepare second challenge (10 USDC) and settle both concurrently -> only one may succeed against 15 USDC cap!
      const payload2 = { ...payload, idempotencyKey: 'proc-usdc-2', stemId: 'stem-bass-usdc' }
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(payload2) })).status).toBe(402)

      const [r1, r2] = await Promise.all([
        app.request('/api/v4/agent-pay/procure', {
          method: 'POST',
          headers: { ...headers, 'X-Payment-Proof': encodeProof('aa'.repeat(32)) },
          body: JSON.stringify(payload),
        }),
        app.request('/api/v4/agent-pay/procure', {
          method: 'POST',
          headers: { ...headers, 'X-Payment-Proof': encodeProof('bb'.repeat(32)) },
          body: JSON.stringify(payload2),
        }),
      ])
      const statuses = [r1.status, r2.status].sort()
      expect(statuses).toEqual([200, 409])
      // External settlement verification ran outside the DB transaction/advisory lock,
      // and the advisory lock serialized the spend-cap check so exactly one request committed.
      expect(settlementChecks).toBeGreaterThanOrEqual(1)

      // 4. Server-side pause kill-switch blocks new procurements with 409 delegate_paused
      const pauseRes = await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ paused: true }),
      })
      expect(pauseRes.status).toBe(200)
      const blockedWhilePaused = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...payload, idempotencyKey: 'proc-paused', amountUnits: '10000000' }),
      })
      expect(blockedWhilePaused.status).toBe(409)
      expect((await blockedWhilePaused.json()).reason).toBe('delegate_paused')

      // Resume restores access
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ paused: false }),
      })).status).toBe(200)
      const budget = await (await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`, { headers })).json()
      expect(budget.assetSymbol).toBe('USDC')
      expect(budget.spentUnits).toBe('100000000')
      expect(budget.remainingCapUnits).toBe('50000000')
      expect(budget.paused).toBe(false)
    } finally {
      await pg.close()
    }
  }, 30000)

  it('preserves settled spend when a quarantined delivery is refused ("Request replacement")', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { smartAccount, delegateId, asset, payee, ownerToken } = await seedAccountAndDelegate(sql, {
        budgetCap: '100000000',
        maxPerOrder: '100000000',
      })
      const app = new Hono()
      app.route(
        '/api/v4/agent-pay',
        agentPayRoutes(sql, {
          scope: {
            origin: 'https://stemproof.vercel.app',
            networkId: ARRANGEMENT_V4_PQ.networkId,
            epoch: ARRANGEMENT_V4_PQ.epoch,
          },
          checkoutContract: ARRANGEMENT_V4_PQ.checkout,
          nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
          verifySettlementProof: async () => ({ ok: true }),
          verifyDeliverable: async () => ({
            overall: 'fail',
            exitCode: 1,
            findings: [{ check: 'audio', code: 'PCM_MISMATCH', status: 'fail', detail: 'Audio mismatch.' }],
            raw: { schema: 'stemproof/review/2', overall: 'fail', checks: [] },
          }),
        }),
      )
      const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      const reqFail = {
        smartAccount,
        delegateId,
        stemId: 'stem-bad',
        idempotencyKey: 'proc-bad-1',
        asset,
        amountUnits: '60000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '44'.repeat(32),
      }
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(reqFail) })).status).toBe(402)
      const qRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { ...headers, 'X-Payment-Proof': encodeProof('cc'.repeat(32)) },
        body: JSON.stringify(reqFail),
      })
      expect(qRes.status).toBe(422)
      const qBody = await qRes.json()

      // Operator requests replacement -> state becomes 'refused', yet settled_at remains set so spentUnits stays 6 XLM!
      const decRes = await app.request(`/api/v4/agent-pay/procurements/${qBody.procurementId}/decision`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision: 'request_replacement', note: 'Audio tampered' }),
      })
      expect(decRes.status).toBe(200)
      expect((await decRes.json()).state).toBe('refused')

      const budget = await (await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`, { headers })).json()
      expect(budget.spentUnits).toBe('60000000')
      expect(budget.remainingCapUnits).toBe('40000000')
    } finally {
      await pg.close()
    }
  }, 30000)

  it('rejects unrelated receipt_jobs txHash in production settlement fallback', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { smartAccount, delegateId, asset, payee, ownerToken } = await seedAccountAndDelegate(sql)
      const unrelatedTx = 'dd'.repeat(32)
      await sql`
        insert into receipt_jobs(profile, hash, state, created, due, bundle)
        values (${ARRANGEMENT_V4_PQ.epoch}, ${unrelatedTx}, 'available', 1, 1, '{}')
      `
      // No verifySettlementProof hook -> uses real production fallback binding check!
      const app = new Hono()
      app.route(
        '/api/v4/agent-pay',
        agentPayRoutes(sql, {
          scope: {
            origin: 'https://stemproof.vercel.app',
            networkId: ARRANGEMENT_V4_PQ.networkId,
            epoch: ARRANGEMENT_V4_PQ.epoch,
          },
          checkoutContract: ARRANGEMENT_V4_PQ.checkout,
          nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
        }),
      )
      const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      const req = {
        smartAccount,
        delegateId,
        stemId: 'stem-bind-test',
        idempotencyKey: 'bind-1',
        asset,
        amountUnits: '10000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '55'.repeat(32),
      }
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(req) })).status).toBe(402)
      const spoof = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { ...headers, 'X-Payment-Proof': encodeProof(unrelatedTx) },
        body: JSON.stringify(req),
      })
      expect(spoof.status).toBe(402)
      expect((await spoof.json()).error).toBe('SETTLEMENT_UNVERIFIED')
    } finally {
      await pg.close()
    }
  }, 30000)

  it('exercises real defaultVerifyDeliverable (wasm.review) on real signed fixture bytes', async () => {
    const wav = readFileSync('fixtures/masters/a.wav')
    const backup = readFileSync('fixtures/masters/a.stpf')
    const brief = readFileSync('fixtures/receipts/arrangement/brief.json', 'utf8')
    const policy = readFileSync('fixtures/trust/policy.json', 'utf8')
    const validators = readFileSync('fixtures/trust/validators.toml', 'utf8')
    const challenge: X402Challenge = {
      networkId: ARRANGEMENT_V4_PQ.networkId,
      epoch: ARRANGEMENT_V4_PQ.epoch,
      checkout: ARRANGEMENT_V4_PQ.checkout,
      asset: ARRANGEMENT_V4_PQ.nativeSac,
      amountUnits: '10000000',
      payee: Keypair.random().publicKey(),
      requiredRightsMask: 1,
      orderDigest: '00'.repeat(32),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      idempotencyKey: 'wasm-real-1',
    }
    const result = await defaultVerifyDeliverable(
      {
        wavBase64: wav.toString('base64'),
        backupBase64: backup.toString('base64'),
        briefJson: brief,
        policyJson: policy,
        validatorsToml: validators,
      },
      challenge,
    )
    expect(['pass', 'fail', 'unknown']).toContain(result.overall)
    expect([0, 1, 2]).toContain(result.exitCode)
    expect(result.raw.schema).toBeDefined()

    // Missing evidence must quarantine with exit 2 (unknown).
    const missing = await defaultVerifyDeliverable(undefined, challenge)
    expect(missing.overall).toBe('unknown')
    expect(missing.exitCode).toBe(2)

    // X-StemProof-Auth bound to a different resourceId or payloadDigest must be rejected (401).
    const { pg, sql } = await setupDb()
    try {
      const ownerKp = Keypair.random()
      const { smartAccount, delegateId } = await seedAccountAndDelegate(sql, { ownerWallet: ownerKp.publicKey() })
      const scope = {
        origin: 'https://stemproof.vercel.app',
        networkId: ARRANGEMENT_V4_PQ.networkId,
        epoch: ARRANGEMENT_V4_PQ.epoch,
      }
      const app = new Hono()
      mountAuthNonceRoutes(app, sql, scope, '/api/v4/auth/nonce')
      app.route('/api/v4/agent-pay', agentPayRoutes(sql, {
        scope,
        checkoutContract: ARRANGEMENT_V4_PQ.checkout,
        nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
      }))
      app.route('/api/v4/smart-accounts', smartAccountRoutes(sql, { scope }))

      const wrongResourcePayload = createHash('sha256').update(`${smartAccount}:${delegateId}:true`).digest('hex')
      const nonceRes = await app.request('/api/v4/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: ownerKp.publicKey(),
          action: 'agent_pause',
          resourceId: `${smartAccount}:00000000-0000-4000-8000-000000000000`,
          payloadDigest: wrongResourcePayload,
          deploymentEpoch: scope.epoch,
        }),
      })
      expect(nonceRes.status).toBe(200)
      const { nonceId, challengeText } = (await nonceRes.json()) as { nonceId: string; challengeText: string }
      const sig = Buffer.from(ownerKp.signMessage(challengeText)).toString('hex')
      const authHeader = Buffer.from(JSON.stringify({
        wallet: ownerKp.publicKey(),
        nonceId,
        signature: sig,
        resourceId: `${smartAccount}:00000000-0000-4000-8000-000000000000`,
        payloadDigest: wrongResourcePayload,
      })).toString('base64')
      const replayRes = await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-StemProof-Auth': authHeader },
        body: JSON.stringify({ paused: true }),
      })
      expect(replayRes.status).toBe(401)

      // smartAccounts add_delegate refuses wrong ownerWallet (403)
      const strangerKp = Keypair.random()
      const delPubkey = createHash('sha256').update('del-stranger').digest('hex')
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString()
      const delDigest = createHash('sha256')
        .update(`${smartAccount}:${delPubkey}:supervisor_agent:100:50:1:${expiresAt}`)
        .digest('hex')
      const delNonce = await app.request('/api/v4/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: strangerKp.publicKey(),
          action: 'add_delegate',
          resourceId: smartAccount,
          payloadDigest: delDigest,
          deploymentEpoch: scope.epoch,
        }),
      })
      const { nonceId: dNonceId, challengeText: dText } = (await delNonce.json()) as { nonceId: string; challengeText: string }
      const addRes = await app.request(`/api/v4/smart-accounts/${smartAccount}/delegates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerWallet: strangerKp.publicKey(),
          delegatePubkey: delPubkey,
          role: 'supervisor_agent',
          maxPerOrder: '50',
          budgetCap: '100',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt,
          nonceId: dNonceId,
          authSignature: Buffer.from(strangerKp.signMessage(dText)).toString('hex'),
        }),
      })
      expect(addRes.status).toBe(403)
    } finally {
      await pg.close()
    }
  }, 30000)

  it('enforces supervisor.ts fail-closed policy (missing account/wrong owner/paused delegate) and planner bounds', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { ownerWallet, ownerToken, smartAccount, delegateId } = await seedAccountAndDelegate(sql, {
        pausedAt: new Date().toISOString(),
      })
      const strangerToken = await createSession(sql, Keypair.random().publicKey())
      const app = supervisor(
        sql,
        'https://stemproof.vercel.app',
        { chat: 'https://example.test/chat', video: 'https://example.test/video', model: 'gpt-test', key: 'test-key-123' },
        new AbortController().signal,
        { networkId: ARRANGEMENT_V4_PQ.networkId },
      )
      const baseBody = (sa: string, del: string) =>
        JSON.stringify({
          id: randomUUID(),
          prompt: 'Move clip 1',
          action: 'agent',
          clips: [{ number: 1, name: 'Drums', start: 0, length: 5, gainPercent: 100 }],
          agentPolicy: {
            smartAccount: sa,
            delegateId: del,
            maxPerOrderUnits: '50000000',
            remainingCapUnits: '100000000',
            requiredRightsMask: 1,
            privateOffer: false,
            rightsEscalation: false,
          },
        })

      // Missing smart account fails closed (409, not open!)
      const unknownSa = StrKey.encodeContract(createHash('sha256').update('missing-sa').digest())
      const missingRes = await app.request('/turn', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: baseBody(unknownSa, delegateId),
      })
      expect(missingRes.status).toBe(409)

      // Wrong owner rejected (403)
      const wrongOwnerRes = await app.request('/turn', {
        method: 'POST',
        headers: { Authorization: `Bearer ${strangerToken}`, 'Content-Type': 'application/json' },
        body: baseBody(smartAccount, delegateId),
      })
      expect(wrongOwnerRes.status).toBe(403)

      // Paused delegate rejected (409 delegate_paused)
      const pausedRes = await app.request('/turn', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: baseBody(smartAccount, delegateId),
      })
      expect(pausedRes.status).toBe(409)
      expect((await pausedRes.json()).reason).toBe('delegate_paused')
      void ownerWallet
    } finally {
      await pg.close()
    }

    const parsedTurn = turn.parse({
      id: randomUUID(),
      prompt: 'Adjust clip 1 start',
      action: 'agent',
      clips: [{ number: 1, name: 'Drums', start: 0, length: 10, gainPercent: 100 }],
      agentPolicy: {
        smartAccount: StrKey.encodeContract(createHash('sha256').update('sa').digest()),
        delegateId: randomUUID(),
        maxPerOrderUnits: '50000000',
        remainingCapUnits: '100000000',
        requiredRightsMask: 1,
        privateOffer: false,
        rightsEscalation: false,
      },
    })
    expect(String(planRequest(parsedTurn).messages[0]!.content)).toContain('CAP-0071')
    expect(checkPlannerPolicy(parsedTurn.agentPolicy).allowed).toBe(true)
    const policy = {
      accountStatus: 'active',
      accountExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      accountBudgetCap: '100',
      accountMaxPerOrder: '50',
      delegateRole: 'supervisor_agent' as const,
      delegateRevokedAt: null,
      delegatePausedAt: new Date().toISOString(),
      delegateExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      delegateBudgetCap: '100',
      delegateMaxPerOrder: '50',
      delegateRequiredRightsMask: 1,
      humanApprovalRequiredForPrivate: true,
      spentUnits: '0',
      requestedAmountUnits: '10',
      requestedRightsMask: 1,
      privateOffer: false,
      rightsEscalation: false,
    } as const
    expect(evaluateDelegatePolicy(policy).allowed).toBe(false)
    const shared = { ...policy, delegatePausedAt: null, accountSpentUnits: '75', delegateBudgetCap: '40', spentUnits: '5' }
    expect(evaluateDelegatePolicy(shared)).toMatchObject({ allowed: true, remainingCapUnits: '25' })
    expect(evaluateDelegatePolicy({ ...shared, spentUnits: '34' })).toMatchObject({ allowed: false, remainingCapUnits: '6' })

    // Exercise every evaluateDelegatePolicy rejection branch.
    const active = { ...policy, delegatePausedAt: null }
    expect(evaluateDelegatePolicy({ ...active, accountStatus: 'expired' })).toMatchObject({ reason: 'account_inactive' })
    expect(evaluateDelegatePolicy({ ...active, accountExpiresAt: new Date(Date.now() - 1000).toISOString() })).toMatchObject({ reason: 'account_inactive' })
    expect(evaluateDelegatePolicy({ ...active, delegateRole: 'editor' })).toMatchObject({ reason: 'delegate_revoked' })
    expect(evaluateDelegatePolicy({ ...active, delegateRevokedAt: new Date().toISOString() })).toMatchObject({ reason: 'delegate_revoked' })
    expect(evaluateDelegatePolicy({ ...active, delegateExpiresAt: new Date(Date.now() - 1000).toISOString() })).toMatchObject({ reason: 'delegate_expired' })
    expect(evaluateDelegatePolicy({ ...active, privateOffer: true })).toMatchObject({ reason: 'private_offer' })
    expect(evaluateDelegatePolicy({ ...active, rightsEscalation: true })).toMatchObject({ reason: 'rights_escalation' })
    expect(evaluateDelegatePolicy({ ...active, requestedRightsMask: 0 })).toMatchObject({ reason: 'rights_mask_mismatch' })
    expect(evaluateDelegatePolicy({ ...active, requestedAmountUnits: '80' })).toMatchObject({ reason: 'over_per_order_cap' })
  }, 30000)

  it('covers route validation, offerings, filtering, and decision edge cases', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { ownerToken, smartAccount, delegateId, asset, payee } = await seedAccountAndDelegate(sql)
      const strangerToken = await createSession(sql, Keypair.random().publicKey())
      const app = new Hono()
      app.route(
        '/api/v4/agent-pay',
        agentPayRoutes(sql, {
          scope: {
            origin: 'https://stemproof.vercel.app',
            networkId: ARRANGEMENT_V4_PQ.networkId,
            epoch: ARRANGEMENT_V4_PQ.epoch,
          },
          checkoutContract: ARRANGEMENT_V4_PQ.checkout,
          nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
        }),
      )
      const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      const sHeaders = { Authorization: `Bearer ${strangerToken}`, 'Content-Type': 'application/json' }

      // GET /offerings
      expect((await app.request('/api/v4/agent-pay/offerings')).status).toBe(401)
      expect((await app.request('/api/v4/agent-pay/offerings', { headers })).status).toBe(200)

      // GET /budget/:sa/:del 400 and 404
      expect((await app.request('/api/v4/agent-pay/budget/bad/bad', { headers })).status).toBe(400)
      const unknownSa = StrKey.encodeContract(createHash('sha256').update('no-sa').digest())
      expect((await app.request(`/api/v4/agent-pay/budget/${unknownSa}/${randomUUID()}`, { headers })).status).toBe(404)

      // POST /pause 400 and 404
      expect((await app.request('/api/v4/agent-pay/delegates/bad/bad/pause', { method: 'POST', headers, body: '{}' })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, { method: 'POST', headers, body: '{"paused":"yes"}' })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/delegates/${unknownSa}/${randomUUID()}/pause`, { method: 'POST', headers, body: '{"paused":true}' })).status).toBe(404)

      // GET /procurements filtering & 400
      expect((await app.request('/api/v4/agent-pay/procurements?smartAccount=bad', { headers })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements?smartAccount=${smartAccount}&delegateId=${delegateId}`, { headers })).status).toBe(200)
      expect((await app.request('/api/v4/agent-pay/procurements/not-a-uuid', { headers })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements/${randomUUID()}`, { headers })).status).toBe(404)

      // POST /procure validation errors
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: 'not-json' })).status).toBe(400)
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: '{}' })).status).toBe(400)
      const base = {
        smartAccount,
        delegateId,
        stemId: 'stem-val',
        idempotencyKey: 'val-1',
        asset,
        amountUnits: '10000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '77'.repeat(32),
      }
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify({ ...base, smartAccount: unknownSa }) })).status).toBe(404)
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify({ ...base, delegateId: randomUUID() }) })).status).toBe(404)
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify({ ...base, asset: TESTNET_USDC.contractId }) })).status).toBe(400)

      // Create an awaiting_human row, inspect GET /:id (403/200), decision (400/404/403/200 hold/refuse/409)
      const escRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...base, idempotencyKey: 'val-esc', privateOffer: true }),
      })
      expect(escRes.status).toBe(409)
      const escId = (await escRes.json()).procurementId as string
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}`, { headers: sHeaders })).status).toBe(403)
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}`, { headers })).status).toBe(200)
      expect((await app.request('/api/v4/agent-pay/procurements/bad/decision', { method: 'POST', headers, body: '{}' })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}/decision`, { method: 'POST', headers, body: '{}' })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements/${randomUUID()}/decision`, { method: 'POST', headers, body: '{"decision":"hold"}' })).status).toBe(404)
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}/decision`, { method: 'POST', headers: sHeaders, body: '{"decision":"hold"}' })).status).toBe(403)
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}/decision`, { method: 'POST', headers, body: '{"decision":"hold"}' })).status).toBe(200)
      expect((await app.request(`/api/v4/agent-pay/procurements/${escId}/decision`, { method: 'POST', headers, body: '{"decision":"refuse"}' })).status).toBe(409)
    } finally {
      await pg.close()
    }
  }, 30000)

  it('covers library, verify endpoint, receipt collector path, replay states, and settlement errors', async () => {
    const { pg, sql } = await setupDb()
    try {
      const { ownerToken, smartAccount, delegateId, asset, payee } = await seedAccountAndDelegate(sql)
      const strangerToken = await createSession(sql, Keypair.random().publicKey())
      const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' }
      const sHeaders = { Authorization: `Bearer ${strangerToken}`, 'Content-Type': 'application/json' }
      const scope = {
        origin: 'https://stemproof.vercel.app',
        networkId: ARRANGEMENT_V4_PQ.networkId,
        epoch: ARRANGEMENT_V4_PQ.epoch,
      }
      let chainCounters: { account: bigint; delegate: bigint; active: boolean } | null = { account: 0n, delegate: 0n, active: true }
      let verifyHook: { ok: boolean; kind?: 'checkout_v4'; error?: string } = { ok: true, kind: 'checkout_v4' }
      let receiptBundle: { state: string; bundle?: Buffer; ledger?: number; reason?: string } = { state: 'pending_rpc' }
      let throwVerifier = false
      const app = new Hono()
      app.route('/api/v4/agent-pay', agentPayRoutes(sql, {
        scope,
        checkoutContract: ARRANGEMENT_V4_PQ.checkout,
        nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
        readChainCounters: async () => chainCounters,
        verifySettlementProof: async () => verifyHook,
        registerReceipt: async () => ({ state: 'pending_rpc' }),
        getReceiptBundle: async () => receiptBundle,
        verifyDeliverableFromReceipt: async () => ({
          overall: 'pass',
          exitCode: 0,
          findings: [{ check: 'audio', code: 'PCM_MATCH', status: 'pass', detail: 'ok' }],
          raw: { schema: 'stemproof/review/2', overall: 'pass', checks: [] },
        }),
        verifyDeliverable: async () => {
          if (throwVerifier) throw new Error('wasm exploded')
          return {
            overall: 'pass',
            exitCode: 0,
            findings: [],
            raw: { schema: 'stemproof/review/2', overall: 'pass', checks: [] },
          }
        },
      }))

      // GET /library & /library/:id/:source
      expect((await app.request('/api/v4/agent-pay/library')).status).toBe(401)
      expect((await app.request('/api/v4/agent-pay/library', { headers })).status).toBe(200)
      expect((await app.request('/api/v4/agent-pay/library/bad/bad', { headers })).status).toBe(404)
      expect((await app.request(`/api/v4/agent-pay/library/${randomUUID()}/${'aa'.repeat(32)}`)).status).toBe(401)
      expect((await app.request(`/api/v4/agent-pay/library/${randomUUID()}/${'aa'.repeat(32)}`, { headers })).status).toBe(404)

      // GET /budget 503 when chain counters unavailable
      chainCounters = null
      expect((await app.request(`/api/v4/agent-pay/budget/${smartAccount}/${delegateId}`, { headers })).status).toBe(503)
      chainCounters = { account: 0n, delegate: 0n, active: true }

      const base = {
        smartAccount,
        delegateId,
        stemId: 'stem-edge',
        idempotencyKey: 'edge-1',
        asset,
        amountUnits: '10000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '88'.repeat(32),
      }

      // networkId mismatch -> 403
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers, body: JSON.stringify({ ...base, networkId: 'ff'.repeat(32) }),
      })).status).toBe(403)

      // Malformed proof -> 400
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': 'not-base64-json' }, body: JSON.stringify(base),
      })).status).toBe(400)

      // Proof submitted before challenge -> 400 CHALLENGE_REQUIRED
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('11'.repeat(32)) }, body: JSON.stringify(base),
      })).status).toBe(400)

      // Request challenge
      const c1 = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base) })
      expect(c1.status).toBe(402)
      const p1Id = (await c1.json()).procurementId as string

      // Verify without tx_hash -> 409 NO_SETTLEMENT_TX
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST', headers })).status).toBe(409)
      expect((await app.request('/api/v4/agent-pay/procurements/bad/verify', { method: 'POST', headers })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST' })).status).toBe(401)
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST', headers: sHeaders })).status).toBe(403)
      expect((await app.request(`/api/v4/agent-pay/procurements/${randomUUID()}/verify`, { method: 'POST', headers })).status).toBe(404)

      // Profile mismatch -> 403
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('11'.repeat(32), 'wrong-epoch') }, body: JSON.stringify(base),
      })).status).toBe(403)

      // Unverified settlement hook -> 402 SETTLEMENT_UNVERIFIED
      verifyHook = { ok: false, error: 'bad tx' }
      chainCounters = { account: 0n, delegate: 0n, active: false }
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('11'.repeat(32)) }, body: JSON.stringify(base),
      })).status).toBe(402)
      const stillOpen = await app.request('/api/v4/agent-pay/procurements/' + p1Id, { headers })
      expect(await stillOpen.json()).toMatchObject({ state: 'challenged', txHash: null })

      // Settle checkout_v4 without deliverable -> enters verifying (202), idempotent replay returns 202
      verifyHook = { ok: true, kind: 'checkout_v4' }
      chainCounters = null
      await sql`update smart_account_delegates set paused_at = now() where id = ${delegateId}`
      const vRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('11'.repeat(32)) }, body: JSON.stringify(base),
      })
      expect(vRes.status).toBe(202)
      await sql`update smart_account_delegates set paused_at = null where id = ${delegateId}`
      chainCounters = { account: 0n, delegate: 0n, active: true }
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers, body: JSON.stringify(base),
      })).status).toBe(202)

      // Verify endpoint pending -> 202, then available -> 200 approved, replay -> 200
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST', headers })).status).toBe(202)
      receiptBundle = { state: 'available', bundle: Buffer.from('{}'), ledger: 6450100 }
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST', headers })).status).toBe(200)
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/verify`, { method: 'POST', headers })).status).toBe(200)
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers, body: JSON.stringify(base),
      })).status).toBe(200)

      // Duplicate tx hash on a new challenge -> 409 DUPLICATE_TX_HASH
      const base2 = { ...base, idempotencyKey: 'edge-2', stemId: 'stem-edge-2' }
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base2) })).status).toBe(402)
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('11'.repeat(32)) }, body: JSON.stringify(base2),
      })).status).toBe(409)

      // Verifier throwing -> caught VERIFIER_ERROR -> 422 quarantined, verify endpoint -> 422, replay -> 422
      verifyHook = { ok: true }
      throwVerifier = true
      const qRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('22'.repeat(32)) }, body: JSON.stringify(base2),
      })
      expect(qRes.status).toBe(422)
      const qId = (await qRes.json()).procurementId as string
      expect((await app.request(`/api/v4/agent-pay/procurements/${qId}/verify`, { method: 'POST', headers })).status).toBe(422)
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers, body: JSON.stringify(base2),
      })).status).toBe(422)

      // Blocked receipt via /verify -> 422 quarantined
      const base3 = { ...base, idempotencyKey: 'edge-3', stemId: 'stem-edge-3' }
      const c3 = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base3) })
      const p3Id = (await c3.json()).procurementId as string
      verifyHook = { ok: true, kind: 'checkout_v4' }
      receiptBundle = { state: 'pending_rpc' }
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('33'.repeat(32)) }, body: JSON.stringify(base3),
      })).status).toBe(202)
      receiptBundle = { state: 'blocked', reason: 'rpc rejected' }
      expect((await app.request(`/api/v4/agent-pay/procurements/${p3Id}/verify`, { method: 'POST', headers })).status).toBe(422)

      // Expired challenge -> 410 CHALLENGE_EXPIRED
      const base4 = { ...base, idempotencyKey: 'edge-4', stemId: 'stem-edge-4' }
      const c4 = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base4) })
      const p4Id = (await c4.json()).procurementId as string
      await sql`update agent_procurements set expires_at = ${new Date(Date.now() - 10_000).toISOString()} where procurement_id = ${p4Id}`
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...headers, 'X-Payment-Proof': encodeProof('44'.repeat(32)) }, body: JSON.stringify(base4),
      })).status).toBe(410)
      expect((await app.request(`/api/v4/agent-pay/procurements/${p4Id}/verify`, { method: 'POST', headers })).status).toBe(409)
      expect((await app.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers, body: JSON.stringify(base4),
      })).status).toBe(409)

      // Inactive on-chain delegate -> 409 delegate_revoked
      chainCounters = { account: 0n, delegate: 0n, active: false }
      const base5 = { ...base, idempotencyKey: 'edge-5', stemId: 'stem-edge-5' }
      const revRes = await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base5) })
      expect(revRes.status).toBe(409)
      expect((await revRes.json()).reason).toBe('delegate_revoked')
      // Replay awaiting_human -> 409
      expect((await app.request('/api/v4/agent-pay/procure', { method: 'POST', headers, body: JSON.stringify(base5) })).status).toBe(409)

      // POST /pause on revoked delegate -> 409 DELEGATE_REVOKED
      await sql`update smart_account_delegates set revoked_at = ${new Date().toISOString()} where id = ${delegateId}`
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST', headers, body: JSON.stringify({ paused: false }),
      })).status).toBe(409)

      // workspace.ts guards and mountPqRoutes collector fallback branches
      await expect(
        workspace(sql, {} as never, 'https://stemproof.vercel.app', new AbortController().signal, {
          network: 'mainnet',
          seed: true,
        }),
      ).rejects.toThrow(/Demo seeding is forbidden on mainnet/)

      const colFetch = async (req: Request) => {
        if (req.url.endsWith('/bundle')) return new Response('missing', { status: 404 })
        if (req.method === 'GET') return new Response('{}', { status: 404 })
        return new Response(JSON.stringify({ state: 'available', ledger: 6450100 }), { status: 200 })
      }
      const wsApp = new Hono()
      mountPqRoutes(wsApp, sql, 'http://localhost:5173', undefined, undefined, { fetch: colFetch } as never)
      expect((await wsApp.request('/api/v4/smart-accounts/' + smartAccount)).status).toBe(401)
      expect((await wsApp.request('/api/v4/smart-accounts/' + smartAccount, { headers })).status).toBe(200)
      expect((await wsApp.request('/api/v4/agent-pay/procurements/' + p1Id + '/verify', { method: 'POST', headers })).status).toBe(200)
      const wsProcId = randomUUID()
      const wsChallenge = {
        networkId: ARRANGEMENT_V4_SA.networkId,
        epoch: ARRANGEMENT_V4_SA.epoch,
        checkout: ARRANGEMENT_V4_SA.checkout,
        asset,
        amountUnits: '10000000',
        payee,
        requiredRightsMask: 1,
        orderDigest: '22'.repeat(32),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        idempotencyKey: 'ws-test-1',
      }
      await sql`
        insert into agent_procurements (
          procurement_id, network_id, smart_account, delegate_id, idempotency_key,
          challenge_digest, state, stem_id, tx_hash, challenge_json
        ) values (
          ${wsProcId}, ${ARRANGEMENT_V4_PQ.networkId}, ${smartAccount}, ${delegateId}, 'ws-test-1',
          ${'33'.repeat(32)}, 'verifying', 'drums', ${'55'.repeat(32)}, ${JSON.stringify(wsChallenge)}::jsonb
        )
      `
      const wsVer = await wsApp.request(`/api/v4/agent-pay/procurements/${wsProcId}/verify`, { method: 'POST', headers })
      expect(wsVer.status).toBe(202)
      expect((await wsVer.json()).receiptState).toBe('waiting_archive')

      // Invalid JSON bodies on /pause and /decision (covers .catch(() => null))
      expect((await app.request(`/api/v4/agent-pay/delegates/${smartAccount}/${delegateId}/pause`, {
        method: 'POST', headers, body: '{bad',
      })).status).toBe(400)
      expect((await app.request(`/api/v4/agent-pay/procurements/${p1Id}/decision`, {
        method: 'POST', headers, body: '{bad',
      })).status).toBe(400)

      // req.items validation & duplicate check (covers L1142-1146 and L1410-1413)
      const catalog = createV4SaCatalog()
      const offering = catalog.offerings()[0]!
      const itemApp = new Hono()
      const itemScope = {
        origin: 'https://stemproof.vercel.app',
        networkId: ARRANGEMENT_V4_PQ.networkId,
        epoch: ARRANGEMENT_V4_PQ.epoch,
      }
      itemApp.route('/api/v4/agent-pay', agentPayRoutes(sql, {
        scope: itemScope,
        checkoutContract: ARRANGEMENT_V4_SA.checkout,
        nativeSac: ARRANGEMENT_V4_SA.nativeSac,
        v4SaCatalog: catalog,
        v4SaEpoch: ARRANGEMENT_V4_SA.epoch,
        verifySettlementProof: async () => ({ ok: true, kind: 'checkout_v4' }),
        registerReceipt: async () => { throw new Error('col down') },
        getReceiptBundle: async () => { throw new Error('col down') },
        verifyDeliverableFromReceipt: async () => ({ overall: 'pass', exitCode: 0, findings: [], raw: { schema: 'stemproof/review/2', overall: 'pass', checks: [] } }),
      }))
      const { ownerToken: itok, smartAccount: isa, delegateId: idel } = await seedAccountAndDelegate(sql, {
        asset: offering.grant.asset,
        budgetCap: '500000000',
        maxPerOrder: '500000000',
        delegateBudgetCap: '500000000',
        delegateMaxPerOrder: '500000000',
        requiredRightsMask: 0,
      })
      const iHeaders = { Authorization: `Bearer ${itok}`, 'Content-Type': 'application/json' }
      const itemReq = {
        smartAccount: isa,
        delegateId: idel,
        stemId: offering.title,
        idempotencyKey: 'item-test-1',
        asset: offering.grant.asset,
        amountUnits: offering.grant.minPrice,
        payee: offering.grant.payee,
        requiredRightsMask: offering.grant.allowedFlags & 1023,
        orderDigest: '66'.repeat(32),
        items: [{ source: offering.grant.source, payee: offering.grant.payee, price: offering.grant.minPrice }],
      }
      const approval = await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders,
        body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-review', rightsEscalation: true }),
      })
      expect(approval.status).toBe(409)
      const approvalId = (await approval.json()).procurementId
      const review = await itemApp.request('/api/v4/agent-pay/procurements/' + approvalId, { headers: iHeaders })
      expect(await review.json()).toMatchObject({
        reviewItems: itemReq.items, state: 'awaiting_human', challenge: null, txHash: null,
      })
      // Changed terms -> 409
      expect((await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ ...itemReq, requiredRightsMask: 0 }),
      })).status).toBe(409)
      // Valid challenge -> 402
      expect((await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify(itemReq),
      })).status).toBe(402)
      // Duplicate pending item with new idempotencyKey -> 409 PENDING_CHECKOUT
      const dupPendingRes = await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-test-2' }),
      })
      expect(dupPendingRes.status).toBe(409)
      const dupPendingBody = await dupPendingRes.json()
      expect(dupPendingBody).toMatchObject({ code: 'PENDING_CHECKOUT', stemId: offering.title })
      expect(dupPendingBody.procurementId).toBeTruthy()
      expect(dupPendingBody.expiresAt).toBeTruthy()

      // GET /library keeps stems empty and exposes the active unpaid checkout separately
      const libPending = await (await itemApp.request('/api/v4/agent-pay/library', { headers: iHeaders })).json()
      expect(libPending.stems).toEqual([])
      expect(libPending.pendingCheckouts).toEqual([
        expect.objectContaining({
          procurementId: dupPendingBody.procurementId,
          smartAccount: isa,
          delegateId: idel,
          stemId: offering.title,
          asset: offering.grant.asset,
          assetSymbol: 'XLM',
          amountUnits: offering.grant.minPrice,
          sources: [offering.grant.source],
        }),
      ])
      // Stranger cannot see owner's pending checkout in /library
      const strangerLib = await (await itemApp.request('/api/v4/agent-pay/library', { headers: sHeaders })).json()
      expect(strangerLib.pendingCheckouts).toEqual([])

      // Canceling the unpaid checkout via /decision transitions it to refused, hides it from pendingCheckouts, and unlocks retry
      expect((await itemApp.request(`/api/v4/agent-pay/procurements/${dupPendingBody.procurementId}/decision`, {
        method: 'POST',
        headers: iHeaders,
        body: JSON.stringify({ decision: 'refuse', note: 'Aborted before broadcast: balance 0' }),
      })).status).toBe(200)
      const libCleared = await (await itemApp.request('/api/v4/agent-pay/library', { headers: iHeaders })).json()
      expect(libCleared.pendingCheckouts).toEqual([])
      // Re-issue challenge with a fresh idempotencyKey now succeeds with 402
      const unlockedRes = await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-test-2' }),
      })
      expect(unlockedRes.status).toBe(402)
      const unlockedId = (await unlockedRes.json()).procurementId as string

      // Safety guard: decision refuses to cancel a challenged row that somehow has a tx_hash
      await sql`update agent_procurements set tx_hash = ${'ef'.repeat(32)} where procurement_id = ${unlockedId}`
      expect((await itemApp.request(`/api/v4/agent-pay/procurements/${unlockedId}/decision`, {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ decision: 'refuse' }),
      })).status).toBe(409)
      await sql`update agent_procurements set tx_hash = null where procurement_id = ${unlockedId}`

      // Expired unpaid checkout is omitted from pendingCheckouts and does not block a fresh retry
      await sql`update agent_procurements set expires_at = ${new Date(Date.now() - 1000).toISOString()} where procurement_id = ${unlockedId}`
      const libExpired = await (await itemApp.request('/api/v4/agent-pay/library', { headers: iHeaders })).json()
      expect(libExpired.pendingCheckouts).toEqual([])
      expect((await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-test-retry' }),
      })).status).toBe(402)

      // Settle while registerReceipt & getReceiptBundle throw -> 202 pending_rpc (covers L1610-1611)
      expect((await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { ...iHeaders, 'X-Payment-Proof': encodeProof('66'.repeat(32), ARRANGEMENT_V4_SA.epoch) },
        body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-test-retry' }),
      })).status).toBe(202)
      // Duplicate via settled row returns ALREADY_PURCHASED
      const dupPaidRes = await itemApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: iHeaders, body: JSON.stringify({ ...itemReq, idempotencyKey: 'item-test-3' }),
      })
      expect(dupPaidRes.status).toBe(409)
      expect((await dupPaidRes.json()).code).toBe('ALREADY_PURCHASED')

      // Production fallback payout matching check (covers L1540)
      const fbApp = new Hono()
      fbApp.route('/api/v4/agent-pay', agentPayRoutes(sql, {
        scope: itemScope,
        checkoutContract: ARRANGEMENT_V4_PQ.checkout,
        nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
      }))
      const fbTx = '77'.repeat(32)
      const fbOrd = '77'.repeat(32)
      await sql`insert into receipt_jobs(profile, hash, state, created, due, bundle) values (${ARRANGEMENT_V4_PQ.epoch}, ${fbTx}, 'available', 1, 1, '{}')`
      await sql`
        insert into license_orders (
          network_id, order_id, payer_wallet, order_digest, settlement_asset, total_stroops, tx_hash, ledger, stem_ids, campaign_label, item_payouts
        ) values (
          ${ARRANGEMENT_V4_PQ.networkId}, ${fbOrd}, ${isa}, ${'78'.repeat(32)}, ${offering.grant.asset},
          ${offering.grant.minPrice}, ${fbTx}, 10, '{}'::uuid[], 'Test', ${JSON.stringify([{ payee: offering.grant.payee, amount: offering.grant.minPrice }])}::jsonb
        ) on conflict do nothing
      `
      const fbReq = {
        smartAccount: isa,
        delegateId: idel,
        stemId: 'fb-stem',
        idempotencyKey: 'fb-1',
        asset: offering.grant.asset,
        amountUnits: offering.grant.minPrice,
        payee: offering.grant.payee,
        requiredRightsMask: 0,
        orderDigest: '78'.repeat(32),
      }
      expect((await fbApp.request('/api/v4/agent-pay/procure', { method: 'POST', headers: iHeaders, body: JSON.stringify(fbReq) })).status).toBe(402)
      const fbProof = encodeProof(fbTx, ARRANGEMENT_V4_PQ.epoch, fbOrd)
      expect((await fbApp.request('/api/v4/agent-pay/procure', {
        method: 'POST', headers: { ...iHeaders, 'X-Payment-Proof': fbProof }, body: JSON.stringify(fbReq),
      })).status).toBe(422)

      // workspace.ts mountPqRoutes collector non-JSON & readChainCounters catch without network access
      const badColFetch = async () => new Response('not-json', { status: 200 })
      const wsApp2 = new Hono()
      mountPqRoutes(wsApp2, sql, 'http://localhost:5173', undefined, undefined, { fetch: badColFetch } as never)
      expect((await wsApp2.request(`/api/v4/agent-pay/procurements/${wsProcId}/verify`, { method: 'POST', headers })).status).toBe(202)
      const codeSpy = vi.spyOn(smartAccountTx, 'requireCurrentAccount').mockResolvedValue(undefined)
      const budgetSpy = vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockRejectedValueOnce(new Error('rpc off'))
      const delSpy = vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockRejectedValueOnce(new Error('rpc off'))
      try {
        expect((await wsApp2.request(`/api/v4/agent-pay/budget/${isa}/${idel}`, { headers: iHeaders })).status).toBe(503)
      } finally {
        codeSpy.mockRestore()
        budgetSpy.mockRestore()
        delSpy.mockRestore()
      }
    } finally {
      await pg.close()
    }
  }, 30000)
})

it.each(['x402-testnet', 'x402-mix-testnet'])('replays %s through the receipt collector, intake and Library', async name => {
  const fixture = JSON.parse(readFileSync('apps/workspace-service/test/' + name + '.json', 'utf8'))
  const { capture, bundle, challenge } = fixture
  const directory = mkdtempSync(join(tmpdir(), 'stemproof-x402-'))
  const store = new Store(directory)
  const profile = ARRANGEMENT_V4_SA
  expect(invocationEvidence(capture, profile.networkPassphrase).checkout).toBe(profile.checkout)
  expect(() => invocationEvidence(capture, 'wrong network')).toThrow()
  const getTxSpy = vi.spyOn(rpc.Server.prototype, 'getTransaction').mockResolvedValueOnce({
    status: rpc.Api.GetTransactionStatus.SUCCESS,
    returnValue: xdr.ScVal.fromXDR(bundle.claims[0].return_value, 'base64'),
    envelopeXdr: xdr.TransactionEnvelope.fromXDR(capture.envelopeXdr, 'base64'),
  } as never)
  try {
    expect(
      await smartAccountTx.verifyOnChainDelegatedSettlement(
        capture.txHash,
        {
          smartAccount: fixture.account,
          asset: challenge.asset,
          payee: challenge.payee,
          amountUnits: challenge.amountUnits,
          checkout: challenge.checkout,
          orderDigest: challenge.orderDigest,
          ...(challenge.items && { items: challenge.items }),
        },
        profile,
      ),
    ).toEqual({ ok: true, kind: 'checkout_v4' })
  } finally {
    getTxSpy.mockRestore()
  }
  const { pg, sql } = await setupDb()
  try {
    const { ownerToken, smartAccount, delegateId } = await seedAccountAndDelegate(sql, fixture)
    const origin = 'http://localhost:5173'
    const app = new Hono()
    const now = Date.now()
    store.register(profile.epoch, capture.txHash, now)
    store.captured(store.claim(now)!, capture, now)
    store.publish(store.claim(now)!, JSON.stringify(bundle), now)
    const collector = createApi(store, profile.epoch, [origin])
    const catalog = createV4SaCatalog()
    mountPqRoutes(app, sql, origin, undefined, catalog, collector, profile)
    const id = randomUUID()
    await sql`insert into receipt_jobs(profile,hash,state,created,due,capture,ledger,bundle)
      values(${profile.epoch},${capture.txHash},'available',0,0,${JSON.stringify(capture)},${capture.ledger},${JSON.stringify(bundle)})`
    await sql`insert into agent_procurements(procurement_id,network_id,smart_account,delegate_id,
      idempotency_key,challenge_digest,state,stem_id,tx_hash,challenge_json)
      values(${id},${profile.networkId},${smartAccount},${delegateId},${challenge.idempotencyKey},
        ${challenge.orderDigest},'verifying','drums',${capture.txHash},${JSON.stringify(challenge)}::jsonb)`
    const verify = async (status: number, code: string) => {
      const response = await app.request('/api/v4/agent-pay/procurements/' + id + '/verify', {
        method: 'POST', headers: { Authorization: 'Bearer ' + ownerToken },
      })
      const result = await response.json()
      expect(response.status, JSON.stringify(result)).toBe(status)
      expect(result.verificationReport.checks).toContainEqual(expect.objectContaining({ code }))
      expect(result.state).toBe(status === 200 ? 'approved' : 'quarantined')
      const headers = { Authorization: 'Bearer ' + ownerToken }
      const path = '/api/v4/agent-pay/library'
      expect((await app.request(path)).status).toBe(401)
      const library = await (await app.request(path, { headers })).json()
      expect(library.stems).toHaveLength(name === 'x402-testnet' ? 1 : 3)
      for (const stem of library.stems) {
        const download = await app.request(path + '/' + id + '/' + stem.source, { headers })
        expect(download.status).toBe(status === 200 ? 200 : 404)
        if (status === 200) expect(Buffer.from(await download.arrayBuffer()).equals(catalog.readWav(stem.source)!)).toBe(true)
      }
      await sql`update agent_procurements set state='verifying' where procurement_id=${id}`
      return result
    }
    expect((await verify(200, 'PCM_MATCH')).exitCode).toBe(0)
    if (challenge.items) {
      const swapped = { ...challenge, items: challenge.items.toReversed() }
      expect(() => verifyAgentReceipt(capture.envelopeXdr, capture.txHash, capture.ledger,
        Buffer.from(JSON.stringify(bundle)), smartAccount, fixture.delegate, fixture.campaign, swapped, profile)).toThrow('CHALLENGE_MISMATCH')
    }
    const original = catalog.readWav
    catalog.readWav = source => {
      const wav = original(source)!
      wav[wav.length - 2] ^= 32
      return wav
    }
    await verify(422, 'SOURCE_MISMATCH')
    catalog.readWav = () => undefined
    expect((await verify(422, 'WAV_MISSING')).exitCode).toBe(2)
    catalog.readWav = () => Buffer.from('invalid')
    expect((await verify(422, 'INVALID_WAV')).exitCode).toBe(1)
    catalog.readWav = original
    await sql`update campaign_smart_accounts set campaign_id=${'ff'.repeat(32)}`
    expect((await verify(422, 'INVALID_RECEIPT')).findings[0].detail).toBe('CAMPAIGN_MISMATCH')
    await sql`update campaign_smart_accounts set campaign_id=${fixture.campaign}`
    expect(() => verifyAgentReceipt(capture.envelopeXdr, capture.txHash, capture.ledger,
      Buffer.from('{}'), smartAccount, fixture.delegate, fixture.campaign, challenge, profile)).toThrow()
    await sql`update receipt_jobs set capture=${JSON.stringify({ ...capture, envelopeXdr: '' })}`
    await verify(422, 'INVALID_RECEIPT')
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
    await pg.close()
  }
}, 30000)

describe('expired-challenge FeeBumpTransaction recovery', () => {
  it('unwraps valid FeeBumpTransaction envelopes and rejects unsigned, zero-fee, or mismatched envelopes', () => {
    const fixture = JSON.parse(readFileSync('apps/workspace-service/test/x402-testnet.json', 'utf8'))
    const profile = ARRANGEMENT_V4_SA
    const inner = TransactionBuilder.fromXDR(fixture.capture.envelopeXdr, profile.networkPassphrase) as Transaction
    expect(unwrapSettlementEnvelope(fixture.capture.envelopeXdr, fixture.capture.txHash, profile.networkPassphrase).hash()).toEqual(inner.hash())

    const sponsor = Keypair.random()
    const bumped = TransactionBuilder.buildFeeBumpTransaction(
      sponsor,
      String(Number(inner.fee) + 1000),
      inner,
      profile.networkPassphrase,
    )
    const unsignedXdr = bumped.toXDR()
    const unsignedHash = Buffer.from(bumped.hash()).toString('hex')
    expect(() => unwrapSettlementEnvelope(unsignedXdr, unsignedHash, profile.networkPassphrase)).toThrow('WRONG_ORDER')

    bumped.sign(sponsor)
    const signedXdr = bumped.toXDR()
    const bumpedHash = Buffer.from(bumped.hash()).toString('hex')
    const unwrapped = unwrapSettlementEnvelope(signedXdr, bumpedHash, profile.networkPassphrase)
    expect(unwrapped).toBeInstanceOf(Transaction)
    expect(unwrapped.hash()).toEqual(inner.hash())
    expect(unwrapped.timeBounds?.maxTime).toBe(inner.timeBounds?.maxTime)

    expect(() => unwrapSettlementEnvelope(signedXdr, fixture.capture.txHash, profile.networkPassphrase)).toThrow('WRONG_ORDER')
    expect(() => unwrapSettlementEnvelope(signedXdr, bumpedHash, 'wrong network')).toThrow()

    const zeroFeeEnv = bumped.toEnvelope()
    zeroFeeEnv.value.tx.fee = 0n
    const zeroFeeBump = new FeeBumpTransaction(zeroFeeEnv, profile.networkPassphrase)
    expect(() =>
      unwrapSettlementEnvelope(zeroFeeBump.toXDR(), Buffer.from(zeroFeeBump.hash()).toString('hex'), profile.networkPassphrase),
    ).toThrow('WRONG_ORDER')
  })

  it('checks inner timeBounds during expired-challenge recovery for both Transaction and FeeBumpTransaction', async () => {
    const fixture = JSON.parse(readFileSync('apps/workspace-service/test/x402-testnet.json', 'utf8'))
    const { capture, bundle, challenge } = fixture
    const profile = ARRANGEMENT_V4_SA
    const inner = TransactionBuilder.fromXDR(capture.envelopeXdr, profile.networkPassphrase) as Transaction
    const innerMaxTimeSec = Number(inner.timeBounds!.maxTime)
    const sponsor = Keypair.random()
    const bumped = TransactionBuilder.buildFeeBumpTransaction(
      sponsor,
      String(Number(inner.fee) + 1000),
      inner,
      profile.networkPassphrase,
    )
    bumped.sign(sponsor)
    const bumpedHash = Buffer.from(bumped.hash()).toString('hex')
    const bumpedXdr = bumped.toXDR()

    const noBoundsInner = new TransactionBuilder(new Account(sponsor.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: profile.networkPassphrase,
    })
      .addOperation(Operation.payment({ destination: sponsor.publicKey(), asset: (await import('@stellar/stellar-sdk')).Asset.native(), amount: '1' }))
      .setTimeout(0)
      .build()
    noBoundsInner.sign(sponsor)
    const noBoundsBump = TransactionBuilder.buildFeeBumpTransaction(sponsor, '200', noBoundsInner, profile.networkPassphrase)
    noBoundsBump.sign(sponsor)
    const noBoundsHash = Buffer.from(noBoundsBump.hash()).toString('hex')

    const directory = mkdtempSync(join(tmpdir(), 'stemproof-x402-fb-'))
    const store = new Store(directory)
    const { pg, sql } = await setupDb()
    const codeSpy = vi.spyOn(smartAccountTx, 'requireCurrentAccount').mockResolvedValue(undefined)
    const budgetSpy = vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({
      cap: 1_000_000_000n,
      spent: 0n,
      maxPerOrder: 1_000_000_000n,
    })
    const delegateSpy = vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockResolvedValue({
      active: true,
      spent: 0n,
      cap: 1_000_000_000n,
      maxPerOrder: 1_000_000_000n,
      expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600),
      requiredRightsMask: 0,
      nonce: 0n,
    } as never)
    try {
      const { ownerToken, smartAccount, delegateId } = await seedAccountAndDelegate(sql, fixture)
      const origin = 'http://localhost:5173'
      const now = Date.now()
      store.register(profile.epoch, capture.txHash, now)
      store.captured(store.claim(now)!, capture, now)
      store.publish(store.claim(now)!, JSON.stringify(bundle), now)
      store.register(profile.epoch, bumpedHash, now)
      store.captured(store.claim(now)!, { ...capture, txHash: bumpedHash, envelopeXdr: bumpedXdr }, now)
      store.publish(store.claim(now)!, JSON.stringify(bundle), now)
      const collector = createApi(store, profile.epoch, [origin])
      const collectorFetch = vi.spyOn(collector, 'fetch')
      const app = new Hono()
      mountPqRoutes(app, sql, origin, undefined, createV4SaCatalog(), collector, profile)

      const makeExpired = async (key: string, txHash: string, envelopeXdr: string, expiresAtSec: number) => {
        const expIso = new Date(expiresAtSec * 1000).toISOString()
        const ch = { ...challenge, idempotencyKey: key, expiresAt: expIso }
        const id = randomUUID()
        await sql`insert into receipt_jobs(profile,hash,state,created,due,capture,ledger,bundle)
          values(${profile.epoch},${txHash},'available',0,0,${JSON.stringify({ ...capture, txHash, envelopeXdr })},${capture.ledger},${JSON.stringify(bundle)})
          on conflict(profile,hash) do update set capture=excluded.capture`
        await sql`insert into agent_procurements(procurement_id,network_id,smart_account,delegate_id,
          idempotency_key,challenge_digest,state,stem_id,challenge_json,expires_at)
          values(${id},${profile.networkId},${smartAccount},${delegateId},${key},
            ${ch.orderDigest},'challenged','drums',${JSON.stringify(ch)}::jsonb,${expIso})`
        collectorFetch.mockClear()
        const res = await app.request('/api/v4/agent-pay/procure', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + ownerToken,
            'Content-Type': 'application/json',
            'X-Payment-Proof': encodeProof(txHash, profile.epoch, '22'.repeat(32)),
          },
          body: JSON.stringify({
            smartAccount,
            delegateId,
            stemId: 'drums',
            idempotencyKey: key,
            asset: ch.asset,
            amountUnits: ch.amountUnits,
            payee: ch.payee,
            requiredRightsMask: ch.requiredRightsMask,
            orderDigest: ch.orderDigest,
          }),
        })
        const fetchedBundle = collectorFetch.mock.calls.some(([req]) =>
          new URL((req as Request).url).pathname.endsWith(`/${txHash}/bundle`),
        )
        return { status: res.status, body: await res.json(), fetchedBundle }
      }

      // Revocation after settlement must not turn certified spend into a zero-spend escalation.
      delegateSpy.mockResolvedValueOnce({ active: false, spent: BigInt(challenge.amountUnits) } as never)
      const directOk = await makeExpired('exp-direct-ok', capture.txHash, capture.envelopeXdr, innerMaxTimeSec)
      expect(directOk.status).toBe(200)
      expect(directOk.body).toMatchObject({ state: 'approved', txHash: capture.txHash })
      expect(directOk.body.zeroSpend).toBeUndefined()
      expect(directOk.fetchedBundle).toBe(true)

      // FeeBumpTransaction with inner maxTime <= expiresAt passes deadline check and envelope unwrap
      // and reaches certificate verification (fails only because the fixture bundle commits to the inner hash).
      const fbPastDeadlineCheck = await makeExpired('exp-fb-ok-bounds', bumpedHash, bumpedXdr, innerMaxTimeSec)
      expect(fbPastDeadlineCheck.status).toBe(409)
      expect(fbPastDeadlineCheck.body.error).toBe('CERTIFICATE_REQUIRED')
      expect(fbPastDeadlineCheck.fetchedBundle).toBe(true)
      let feeBumpErr: unknown
      try {
        verifyAgentReceipt(
          bumpedXdr,
          bumpedHash,
          capture.ledger,
          Buffer.from(JSON.stringify(bundle)),
          smartAccount,
          fixture.delegate,
          fixture.campaign,
          { ...challenge, expiresAt: new Date(innerMaxTimeSec * 1000).toISOString() },
          profile,
        )
      } catch (err) {
        feeBumpErr = err
      }
      expect(feeBumpErr).toBeDefined()
      expect((feeBumpErr as { message?: string })?.message).not.toBe('WRONG_ORDER')
      expect((feeBumpErr as { code?: string })?.code).toBeTruthy()

      // FeeBumpTransaction with inner maxTime > expiresAt is rejected before fetching the bundle
      const fbLate = await makeExpired('exp-fb-late', bumpedHash, bumpedXdr, innerMaxTimeSec - 1)
      expect(fbLate.status).toBe(409)
      expect(fbLate.fetchedBundle).toBe(false)

      // FeeBumpTransaction wrapping inner transaction with maxTime=0 is rejected before fetching the bundle
      const fbUnbounded = await makeExpired('exp-fb-unbounded', noBoundsHash, noBoundsBump.toXDR(), innerMaxTimeSec)
      expect(fbUnbounded.status).toBe(409)
      expect(fbUnbounded.fetchedBundle).toBe(false)

      // Direct transaction with inner maxTime > expiresAt is rejected before fetching the bundle
      const directLate = await makeExpired('exp-direct-late', capture.txHash, capture.envelopeXdr, innerMaxTimeSec - 1)
      expect(directLate.status).toBe(409)
      expect(directLate.fetchedBundle).toBe(false)
    } finally {
      codeSpy.mockRestore()
      budgetSpy.mockRestore()
      delegateSpy.mockRestore()
      store.close()
      rmSync(directory, { recursive: true, force: true })
      await pg.close()
    }
  }, 30000)
})
