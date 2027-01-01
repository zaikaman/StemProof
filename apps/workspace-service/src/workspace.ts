import { unwrapSettlementEnvelope, verifyAgentReceipt } from './agentReceipt.ts'
import { supervisor } from './supervisor.ts'
import { supervisorConfig, verifyDatabaseIdentity, type EnvironmentIdentity } from './config.ts'
import {
  arrangementApi,
  CATALOG,
  DEPLOYMENTS,
  TESTNET,
  type Profile,
} from '../../../packages/stellar/src/deployment.ts'
import type postgres from 'postgres'
import * as wasm from '../../../generated/stemproof.js'
import { catalog, seedArrangementStems, type Storage } from './catalog.ts'
import { matchesCatalogAgreement, createV4SaCatalog, type V4SaCatalog } from './catalogV4Sa.ts'
import { hostedReceipts } from './hostedReceipts.ts'
import { logMetrics } from '../../receipt-service/src/logging.ts'
import { mountCompliance } from "./reviewEvidence.ts"
import { mountViewKeys } from './permissions.ts'
import { mountAuthNonceRoutes } from './authNonce.ts'
import { pqKeysRoutes } from './pqKeys.ts'
import { smartAccountRoutes, type ExpectedSmartAccountState } from './smartAccounts.ts'
import { agentPayRoutes } from './agentPay.ts'
import { readOnChainPqKey } from '../../../packages/stellar/src/pqTx.ts'
import { readOnChainBudget, readOnChainCampaignInfo, readOnChainDelegate } from '../../../packages/stellar/src/smartAccountWallet.ts'
import { requireCurrentAccount, verifyOnChainDelegatedSettlement } from '../../../packages/stellar/src/smartAccountTx.ts'

export async function verifyOnChainSmartAccount(
  contractId: string,
  expected: ExpectedSmartAccountState,
  profile: Profile = CATALOG,
): Promise<boolean> {
  try {
    const expiresMs = Date.parse(expected.expiresAt)
    if (!Number.isFinite(expiresMs)) return false
    const expectedCap = BigInt(expected.budgetCap)
    const expectedMaxPerOrder = BigInt(expected.maxPerOrder)
    const [, budget, info] = await Promise.all([
      requireCurrentAccount(contractId, profile),
      readOnChainBudget(contractId, expected.asset, profile),
      readOnChainCampaignInfo(contractId, profile),
    ])
    if (!budget || !info) return false
    return (
      budget.cap === expectedCap &&
      budget.maxPerOrder === expectedMaxPerOrder &&
      info.rootPubkeyHex.toLowerCase() === expected.rootPubkeyHex.toLowerCase() &&
      info.expiresAt === BigInt(Math.floor(expiresMs / 1000)) &&
      info.campaignId.toLowerCase() === expected.campaignId.toLowerCase() &&
      info.credentialId === expected.ownerPasskeyId
    )
  } catch {
    return false
  }
}

async function readChainCounters(smartAccount: string, asset: string, delegatePubkey: string) {
  try {
    const [, budget, grant] = await Promise.all([
      requireCurrentAccount(smartAccount, CATALOG),
      readOnChainBudget(smartAccount, asset, CATALOG),
      readOnChainDelegate(smartAccount, delegatePubkey, CATALOG),
    ])
    return budget && grant ? { account: budget.spent, delegate: grant.spent, active: grant.active } : null
  } catch {
    return null
  }
}

export interface WorkspaceOptions {
  network?: 'testnet' | 'mainnet'
  seed?: boolean
  identity?: EnvironmentIdentity
}

const RECOVERY_ROUTE = /^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/

export function mountCatalog(
  app: ReturnType<typeof catalog>,
  prefix: ReturnType<typeof arrangementApi>,
  target: Pick<ReturnType<typeof catalog>, 'fetch'>,
  deployment: Pick<Profile, 'status'>,
) {
  app.all(`${prefix}*`, c => {
    const url = new URL(c.req.url)
    url.pathname = '/api/v2/' + url.pathname.slice(prefix.length)
    if (deployment.status === 'recovery-only' && !RECOVERY_ROUTE.test(url.pathname)) return c.notFound()
    return target.fetch(new Request(url, c.req.raw))
  })
}

export async function workspace(
  sql: postgres.Sql,
  storage: Storage,
  origin: string,
  signal: AbortSignal,
  options: WorkspaceOptions = {},
) {
  const network = options.network ?? 'testnet'
  const shouldSeed = options.seed ?? network === 'testnet'
  if (shouldSeed && network !== 'testnet') {
    throw Error(`Demo seeding is forbidden on ${network}`)
  }
  if (network !== TESTNET.network || (options.identity &&
      (options.identity.network !== network || options.identity.networkId !== TESTNET.networkId))) {
    throw Error('Workspace requires the enrolled Stellar Testnet identity')
  }
  if (options.identity) {
    await verifyDatabaseIdentity(sql, options.identity)
  }
  if (shouldSeed) {
    await seedArrangementStems(sql, storage)
  }
  const app = catalog(sql, storage, origin, TESTNET, { signal, agentCatalog: false })

  const arrangements = catalog(sql, storage, origin, CATALOG, { signal, agentCatalog: shouldSeed })
  const scope = { origin, networkId: CATALOG.networkId, epoch: CATALOG.epoch }
  app.use('/api/v4/*', async (c, next) => {
    await next()
    // Mounted recovery catalogs count their own denials under the original epoch.
    if (!/^\/api\/v4\/(recovery|assets)\//.test(c.req.path) && [401, 403].includes(c.res.status))
      logMetrics(scope.epoch, { accessDenials: 1 })
  })
  mountAuthNonceRoutes(app, sql, scope, '/api/v4/compliance/auth/nonce')
  mountCompliance(app, sql, storage, scope)
  const collectors = new Map<string, Awaited<ReturnType<typeof hostedReceipts>>>()
  for (const deployment of DEPLOYMENTS) {
    collectors.set(deployment.epoch, await hostedReceipts(sql, origin, signal,
      { profile: deployment.epoch, checkout: deployment.checkout }, options.identity))
    if (deployment.status === 'recovery-only' && !('assetContract' in deployment)) {
      mountCatalog(app, arrangementApi(deployment), catalog(sql, storage, origin, deployment), deployment)
    }
  }
  const catalogCollector = collectors.get(CATALOG.epoch)!
  const v4SaCatalog = shouldSeed ? createV4SaCatalog() : undefined
  app.route('/api/v3/supervisor', supervisor(sql, origin, supervisorConfig(), signal, {
    readChainCounters,
    networkId: options.identity?.networkId ?? CATALOG.networkId,
  }))
  mountPqRoutes(app, sql, origin, options.identity, v4SaCatalog, catalogCollector)
  mountCatalog(app, '/api/v3/', arrangements, CATALOG)
  app.all('/v1/receipts/:profile/*', c => collectors.get(c.req.param('profile'))?.fetch(c.req.raw) ?? c.notFound())
  return app
}

export function mountPqRoutes(
  app: ReturnType<typeof catalog>,
  sql: postgres.Sql,
  origin: string,
  identity?: EnvironmentIdentity,
  v4SaCatalog?: V4SaCatalog,
  v4SaCollector?: Awaited<ReturnType<typeof hostedReceipts>>,
  receiptProfile: Profile = CATALOG,
) {
  const pqScope = {
    origin,
    networkId: identity?.networkId ?? CATALOG.networkId,
    epoch: CATALOG.epoch,
  }
  mountViewKeys(app, sql, pqScope)
  mountAuthNonceRoutes(app, sql, pqScope, '/api/v4/auth/nonce')
  app.route('/api/v4/pq-keys', pqKeysRoutes(sql, {
    scope: pqScope,
    contractId: CATALOG.checkout,
    verifyOnChain: async (owner, keyId, expectedHex) => {
      try {
        const readback = await readOnChainPqKey(owner, keyId, CATALOG)
        return Boolean(readback && readback === expectedHex)
      } catch {
        return false
      }
    },
  }))
  app.route('/api/v4/smart-accounts', smartAccountRoutes(sql, {
    scope: pqScope,
    verifyOnChainAccount: (contractId, expected) => verifyOnChainSmartAccount(contractId, expected, CATALOG),
    verifyOnChainDelegate: async (contractId, delegatePubkey, expectedActive) => {
      try {
        const [, grant] = expectedActive
          ? await Promise.all([
              requireCurrentAccount(contractId, CATALOG),
              readOnChainDelegate(contractId, delegatePubkey, CATALOG),
            ])
          : [undefined, await readOnChainDelegate(contractId, delegatePubkey, CATALOG)]
        return Boolean(grant && grant.active === expectedActive)
      } catch {
        return false
      }
    },
  }))
  app.route('/api/v4/agent-pay', agentPayRoutes(sql, {
    scope: pqScope,
    checkoutContract: receiptProfile.checkout,
    nativeSac: receiptProfile.nativeSac,
    v4SaEpoch: receiptProfile.epoch,
    ...(v4SaCatalog ? { v4SaCatalog } : {}),
    ...(v4SaCollector
      ? {
          registerReceipt: async (txHash: string) => {
            const res = await v4SaCollector.fetch(
              new Request(`${origin}/v1/receipts/${receiptProfile.epoch}/${txHash}`, {
                method: 'PUT',
                headers: { Origin: origin },
              }),
            )
            if (!res.ok) return { state: 'pending_rpc', reason: `HTTP ${res.status}` }
            const data = (await res.json().catch(() => ({}))) as { state?: string; reason?: string }
            return { state: data.state ?? 'pending_rpc', ...(data.reason ? { reason: data.reason } : {}) }
          },
          getReceiptBundle: async (txHash: string) => {
            let statusRes = await v4SaCollector.fetch(
              new Request(`${origin}/v1/receipts/${receiptProfile.epoch}/${txHash}`, {
                headers: { Origin: origin },
              }),
            )
            if (statusRes.status === 404) {
              statusRes = await v4SaCollector.fetch(
                new Request(`${origin}/v1/receipts/${receiptProfile.epoch}/${txHash}`, {
                  method: 'PUT',
                  headers: { Origin: origin },
                }),
              )
            }
            if (!statusRes.ok) return { state: 'pending_rpc' }
            const statusData = (await statusRes.json().catch(() => ({}))) as {
              state?: string
              ledger?: number
              reason?: string
            }
            const state = statusData.state ?? 'pending_rpc'
            if (state !== 'available') {
              return {
                state,
                ...(statusData.ledger ? { ledger: statusData.ledger } : {}),
                ...(statusData.reason ? { reason: statusData.reason } : {}),
              }
            }
            const proofRes = await v4SaCollector.fetch(
              new Request(`${origin}/v1/receipts/${receiptProfile.epoch}/${txHash}/bundle`, {
                headers: { Origin: origin },
              }),
            )
            if (!proofRes.ok) return { state: 'waiting_archive' }
            const bundle = Buffer.from(await proofRes.arrayBuffer())
            return {
              state: 'available',
              bundle,
              ...(statusData.ledger ? { ledger: statusData.ledger } : {}),
            }
          },
          verifyDeliverableFromReceipt: async ({ txHash, bundle, stemId, smartAccount, delegatePubkey, challenge }) => {
            const [record] = await sql<{ envelope: string; ledger: number; campaign_id: string }[]>`
              select capture::jsonb->>'envelopeXdr' as envelope, ledger, sa.campaign_id from receipt_jobs r
              join campaign_smart_accounts sa on sa.contract_id = ${smartAccount}
              where r.profile = ${receiptProfile.epoch} and r.hash = ${txHash} and r.state = 'available'
            `
            let items: ReturnType<typeof verifyAgentReceipt>
            try {
              if (!record) throw Error('MISSING_CAPTURE')
              items = verifyAgentReceipt(record.envelope, txHash, record.ledger, bundle, smartAccount, delegatePubkey, record.campaign_id, challenge, receiptProfile)
            } catch (error) {
              logMetrics(receiptProfile.epoch, { verificationErrors: 1 })
              const detail = error instanceof Error ? error.message : String(error)
              const findings = [{ check: 'settlement', code: 'INVALID_RECEIPT', status: 'fail', detail }]
              return { overall: 'fail', exitCode: 1, findings, raw: { schema: 'stemproof/review/2', overall: 'fail', checks: findings } }
            }
            const findings = [{
              check: 'settlement', code: 'CHECKOUT_V4_SETTLED', status: 'pass',
              detail: 'Verified ' + items.length + ' payout(s) in ledger ' + record!.ledger + ' for ' + smartAccount.slice(0, 8) + '…',
            }]
            for (const line of items) {
              const offering = v4SaCatalog?.findById(line.source)
              if (!offering || !v4SaCatalog || (!challenge.items && offering.title !== stemId) ||
                  !matchesCatalogAgreement(offering, line.agreementDigest) || offering.grant.minPrice !== line.price) {
                findings.push({ check: 'evidence', code: 'OFFERING_NOT_FOUND', status: 'fail', detail: 'Recording or terms differ from the signed order.' })
                continue
              }
              try {
                const wav = v4SaCatalog.readWav(line.source)
                if (!wav) throw Error('WAV_MISSING')
                const match = JSON.parse(wasm.importRecording(wav)).digest === line.source
                findings.push({ check: 'audio', code: match ? 'PCM_MATCH' : 'SOURCE_MISMATCH',
                  status: match ? 'pass' : 'fail', detail: offering.title + (match ? ' matches the signed recording.' : ' differs from the signed recording.') })
              } catch (error) {
                const missing = error instanceof Error && (error.message === 'WAV_MISSING' || 'code' in error)
                findings.push({ check: 'audio', code: missing ? 'WAV_MISSING' : 'INVALID_WAV',
                  status: missing ? 'unknown' : 'fail', detail: offering.title + (missing ? ' is unavailable.' : ' could not be decoded.') })
              }
            }
            findings.push({ check: 'challenge_binding', code: 'CHALLENGE_MATCH', status: 'pass',
              detail: 'The signed order matches the campaign, price and recipients.' })
            const overall = findings.some(f => f.status === 'fail') ? 'fail' : findings.some(f => f.status === 'unknown') ? 'unknown' : 'pass'
            return {
              overall,
              exitCode: overall === 'pass' ? 0 : overall === 'unknown' ? 2 : 1,
              findings,
              raw: {
                schema: 'stemproof/review/2',
                overall,
                checks: findings,
              },
            }
          },
        }
      : {}),
    readChainCounters,
    verifySettlementProof: async (proof, challenge, smartAccount, delegatePubkey) => {
      if (!smartAccount) return { ok: false, error: 'Missing smartAccount for settlement verification.' }
      try {
        if (Date.parse(challenge.expiresAt) <= Date.now() && v4SaCollector && delegatePubkey) {
          const [row] = await sql<{ envelope: string; ledger: number; campaign_id: string }[]>`
            select capture::jsonb->>'envelopeXdr' as envelope, ledger, sa.campaign_id from receipt_jobs r
            join campaign_smart_accounts sa on sa.contract_id = ${smartAccount}
            where r.profile = ${receiptProfile.epoch} and r.hash = ${proof.txHash} and r.state = 'available'
          `
          if (!row) return { ok: false, error: 'Waiting for certified settlement.' }
          const tx = unwrapSettlementEnvelope(row.envelope, proof.txHash, receiptProfile.networkPassphrase)
          const maxTime = tx.timeBounds?.maxTime
          const expiresAtMs = Date.parse(challenge.expiresAt)
          if (
            !Number.isSafeInteger(expiresAtMs) ||
            typeof maxTime !== 'string' ||
            !/^\d+$/.test(maxTime) ||
            BigInt(maxTime) <= 0n ||
            BigInt(maxTime) * 1000n > BigInt(expiresAtMs)
          )
            return { ok: false, error: 'Settlement outside the payment challenge.' }
          const bundle = await v4SaCollector.fetch(new Request(
            `${origin}/v1/receipts/${receiptProfile.epoch}/${proof.txHash}/bundle`, { headers: { Origin: origin } },
          ))
          if (!bundle.ok) return { ok: false, error: 'Missing certificate.' }
          verifyAgentReceipt(row.envelope, proof.txHash, row.ledger, Buffer.from(await bundle.arrayBuffer()),
            smartAccount, delegatePubkey, row.campaign_id, challenge, receiptProfile)
          return { ok: true, kind: 'checkout_v4', certified: true }
        }
        return await verifyOnChainDelegatedSettlement(
          proof.txHash,
          {
            smartAccount,
            asset: challenge.asset,
            payee: challenge.payee,
            amountUnits: challenge.amountUnits,
            checkout: challenge.checkout,
            orderDigest: challenge.orderDigest,
            ...(challenge.items && { items: challenge.items }),
          },
          receiptProfile,
        )
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'On-chain settlement lookup failed.',
        }
      }
    },
  }))
}
