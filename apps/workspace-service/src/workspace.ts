import { Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { verifyAgentReceipt } from './agentReceipt.ts'
import { supervisor } from './supervisor.ts'
import { supervisorConfig, verifyDatabaseIdentity, type EnvironmentIdentity } from './config.ts'
import { complianceProfile, confidentialProfile, TESTNET, ARRANGEMENT, CATALOG, ARRANGEMENT_ASSETS, ARRANGEMENT_V4_PQ, ARRANGEMENT_V4_SA, HISTORICAL_ARRANGEMENT as previous } from '../../../packages/stellar/src/deployment.ts'
import type postgres from 'postgres'
import * as wasm from '../../../generated/stemproof.js'
import { catalog, seedArrangementStems, type Storage } from './catalog.ts'
import { matchesCatalogAgreement, createV4SaCatalog, type V4SaCatalog } from './catalogV4Sa.ts'
import { hostedReceipts } from './hostedReceipts.ts'
import { mountCompliance } from "./reviewEvidence.ts"
import { mountViewKeys } from './permissions.ts'
import { mountAuthNonceRoutes } from './authNonce.ts'
import { pqKeysRoutes } from './pqKeys.ts'
import { smartAccountRoutes } from './smartAccounts.ts'
import { agentPayRoutes } from './agentPay.ts'
import { readOnChainPqKey } from '../../../packages/stellar/src/pqTx.ts'
import { readOnChainBudget, readOnChainDelegate } from '../../../packages/stellar/src/smartAccountWallet.ts'
import { verifyOnChainDelegatedSettlement } from '../../../packages/stellar/src/smartAccountTx.ts'

async function readChainCounters(smartAccount: string, asset: string, delegatePubkey: string) {
  try {
    const [budget, grant] = await Promise.all([
      readOnChainBudget(smartAccount, asset, ARRANGEMENT_V4_SA),
      readOnChainDelegate(smartAccount, delegatePubkey, ARRANGEMENT_V4_SA),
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
  if (options.identity) {
    await verifyDatabaseIdentity(sql, options.identity)
  }
  if (shouldSeed) {
    await seedArrangementStems(sql, storage)
  }
  const app = catalog(sql, storage, origin)

  const collector = await hostedReceipts(sql, origin, signal, { profile: TESTNET.epoch, checkout: TESTNET.checkout }, options.identity)
  const assets = catalog(sql, storage, origin, ARRANGEMENT_ASSETS)
  const assetCollector = await hostedReceipts(sql, origin, signal, { profile: ARRANGEMENT_ASSETS.epoch, checkout: ARRANGEMENT_ASSETS.checkout }, options.identity)
  app.all('/api/v4/assets/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v4/assets/', '/api/v2/')
    if (!/^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(url.pathname)) return c.notFound()
    return assets.fetch(new Request(url, c.req.raw))
  })
  const arrangements = catalog(sql, storage, origin, CATALOG)
  const previousCatalog = catalog(sql, storage, origin, ARRANGEMENT)
  app.all('/api/v3/previous/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/previous/', '/api/v2/')
    if (!/^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(url.pathname)) return c.notFound()
    return previousCatalog.fetch(new Request(url, c.req.raw))
  })
  const historical = catalog(sql, storage, origin, previous)
  const historicalCollector = await hostedReceipts(sql, origin, signal, {profile:previous.epoch, checkout:previous.checkout}, options.identity)
  const newCollector = await hostedReceipts(sql, origin, signal, {profile:ARRANGEMENT.epoch,checkout:ARRANGEMENT.checkout}, options.identity)
  app.all('/api/v3/history/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
    if (!/^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(url.pathname)) return c.notFound()
    return historical.fetch(new Request(url, c.req.raw))
  })
  const complianceCollector = await hostedReceipts(sql, origin, signal, {profile:complianceProfile.epoch,checkout:complianceProfile.checkout},options.identity)
  if(network==="testnet"){
    const scope={origin,networkId:options.identity?.networkId??complianceProfile.networkId,epoch:complianceProfile.epoch}
    mountAuthNonceRoutes(app,sql,scope,"/api/v4/compliance/auth/nonce")
    mountCompliance(app,sql,storage,scope)
  }
  const confidentialCollector = await hostedReceipts(sql, origin, signal, { profile: confidentialProfile.epoch, checkout: confidentialProfile.checkout }, options.identity)
  const v4SaCollector = await hostedReceipts(sql, origin, signal, { profile: ARRANGEMENT_V4_SA.epoch, checkout: ARRANGEMENT_V4_SA.checkout }, options.identity)
  const v4SaCatalog = shouldSeed ? createV4SaCatalog() : undefined
  app.route('/api/v3/supervisor', supervisor(sql, origin, supervisorConfig(), signal, {
    readChainCounters,
    networkId: options.identity?.networkId ?? ARRANGEMENT_V4_PQ.networkId,
  }))
  mountPqRoutes(app, sql, origin, options.identity, v4SaCatalog, v4SaCollector)
  app.all('/api/v3/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
    return arrangements.fetch(new Request(url, c.req.raw))
  })
  const collectors = new Map<string, typeof collector>([
    [confidentialProfile.epoch, confidentialCollector],
    [complianceProfile.epoch, complianceCollector],
    [ARRANGEMENT_V4_SA.epoch, v4SaCollector],
    [ARRANGEMENT_ASSETS.epoch, assetCollector],
    [TESTNET.epoch, collector], [ARRANGEMENT.epoch, newCollector], [previous.epoch, historicalCollector],
  ])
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
) {
  const pqScope = {
    origin,
    networkId: identity?.networkId ?? ARRANGEMENT_V4_PQ.networkId,
    epoch: ARRANGEMENT_V4_PQ.epoch,
  }
  mountViewKeys(app, sql, pqScope)
  mountAuthNonceRoutes(app, sql, pqScope, '/api/v4/auth/nonce')
  app.route('/api/v4/pq-keys', pqKeysRoutes(sql, {
    scope: pqScope,
    contractId: ARRANGEMENT_V4_PQ.checkout,
    verifyOnChain: async (owner, keyId, expectedHex) => {
      try {
        const readback = await readOnChainPqKey(owner, keyId, ARRANGEMENT_V4_PQ)
        return Boolean(readback && readback === expectedHex)
      } catch {
        return false
      }
    },
  }))
  app.route('/api/v4/smart-accounts', smartAccountRoutes(sql, {
    scope: pqScope,
    verifyOnChainAccount: async (contractId, asset) => {
      try {
        return Boolean(await readOnChainBudget(contractId, asset, ARRANGEMENT_V4_PQ))
      } catch {
        return false
      }
    },
    verifyOnChainDelegate: async (contractId, delegatePubkey, expectedActive) => {
      try {
        const grant = await readOnChainDelegate(contractId, delegatePubkey, ARRANGEMENT_V4_PQ)
        return Boolean(grant && grant.active === expectedActive)
      } catch {
        return false
      }
    },
  }))
  app.route('/api/v4/agent-pay', agentPayRoutes(sql, {
    scope: pqScope,
    checkoutContract: ARRANGEMENT_V4_SA.checkout,
    nativeSac: ARRANGEMENT_V4_SA.nativeSac,
    v4SaEpoch: ARRANGEMENT_V4_SA.epoch,
    ...(v4SaCatalog ? { v4SaCatalog } : {}),
    ...(v4SaCollector
      ? {
          registerReceipt: async (txHash: string) => {
            const res = await v4SaCollector.fetch(
              new Request(`${origin}/v1/receipts/${ARRANGEMENT_V4_SA.epoch}/${txHash}`, {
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
              new Request(`${origin}/v1/receipts/${ARRANGEMENT_V4_SA.epoch}/${txHash}`, {
                headers: { Origin: origin },
              }),
            )
            if (statusRes.status === 404) {
              statusRes = await v4SaCollector.fetch(
                new Request(`${origin}/v1/receipts/${ARRANGEMENT_V4_SA.epoch}/${txHash}`, {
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
              new Request(`${origin}/v1/receipts/${ARRANGEMENT_V4_SA.epoch}/${txHash}/bundle`, {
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
              where r.profile = ${ARRANGEMENT_V4_SA.epoch} and r.hash = ${txHash} and r.state = 'available'
            `
            let items: ReturnType<typeof verifyAgentReceipt>
            try {
              if (!record) throw Error('MISSING_CAPTURE')
              items = verifyAgentReceipt(record.envelope, txHash, record.ledger, bundle, smartAccount, delegatePubkey, record.campaign_id, challenge)
            } catch (error) {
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
            where r.profile = ${ARRANGEMENT_V4_SA.epoch} and r.hash = ${proof.txHash} and r.state = 'available'
          `
          if (!row) return { ok: false, error: 'Waiting for certified settlement.' }
          const tx = TransactionBuilder.fromXDR(row.envelope, ARRANGEMENT_V4_SA.networkPassphrase)
          const deadline = tx instanceof Transaction && Number(tx.timeBounds?.maxTime)
          if (!deadline || deadline * 1000 > Date.parse(challenge.expiresAt))
            return { ok: false, error: 'Settlement outside the payment challenge.' }
          const bundle = await v4SaCollector.fetch(new Request(
            `${origin}/v1/receipts/${ARRANGEMENT_V4_SA.epoch}/${proof.txHash}/bundle`, { headers: { Origin: origin } },
          ))
          if (!bundle.ok) return { ok: false, error: 'Missing certificate.' }
          verifyAgentReceipt(row.envelope, proof.txHash, row.ledger, Buffer.from(await bundle.arrayBuffer()),
            smartAccount, delegatePubkey, row.campaign_id, challenge)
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
          ARRANGEMENT_V4_SA,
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
