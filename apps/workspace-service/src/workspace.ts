import { supervisor } from './supervisor.ts'
import { supervisorConfig, verifyDatabaseIdentity, type EnvironmentIdentity } from './config.ts'
import { TESTNET, ARRANGEMENT, ARRANGEMENT_ASSETS, ARRANGEMENT_V4_PQ, HISTORICAL_ARRANGEMENT as previous } from '../../../packages/stellar/src/deployment.ts'
import type postgres from 'postgres'
import { catalog, seedArrangementStems, type Storage } from './catalog.ts'
import { hostedReceipts } from './hostedReceipts.ts'
import { mountAuthNonceRoutes } from './authNonce.ts'
import { pqKeysRoutes } from './pqKeys.ts'
import { smartAccountRoutes } from './smartAccounts.ts'
import { readOnChainPqKey } from '../../../packages/stellar/src/pqTx.ts'
import { readOnChainBudget, readOnChainDelegate } from '../../../packages/stellar/src/smartAccountWallet.ts'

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
    return assets.fetch(new Request(url, c.req.raw))
  })
  const arrangements = catalog(sql, storage, origin, ARRANGEMENT)
  const historical = catalog(sql, storage, origin, previous)
  const historicalCollector = await hostedReceipts(sql, origin, signal, {profile:previous.epoch, checkout:previous.checkout}, options.identity)
  const newCollector = await hostedReceipts(sql, origin, signal, {profile:ARRANGEMENT.epoch,checkout:ARRANGEMENT.checkout}, options.identity)
  app.all('/api/v3/history/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
    if (!/^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(url.pathname)) return c.notFound()
    return historical.fetch(new Request(url, c.req.raw))
  })
  app.route('/api/v3/supervisor', supervisor(sql, origin, supervisorConfig(), signal))
  mountPqRoutes(app, sql, origin, options.identity)
  app.all('/api/v3/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
    return arrangements.fetch(new Request(url, c.req.raw))
  })
  const collectors = new Map<string, typeof collector>([
    [ARRANGEMENT_ASSETS.epoch, assetCollector],
    [TESTNET.epoch, collector], [ARRANGEMENT.epoch, newCollector], [previous.epoch, historicalCollector],
  ])
  app.all('/v1/receipts/:profile/*', c => collectors.get(c.req.param('profile'))?.fetch(c.req.raw) ?? c.notFound())
  return app
}

export function mountPqRoutes(app: ReturnType<typeof catalog>, sql: postgres.Sql, origin: string, identity?: EnvironmentIdentity) {
  const pqScope = {
    origin,
    networkId: identity?.networkId ?? ARRANGEMENT_V4_PQ.networkId,
    epoch: ARRANGEMENT_V4_PQ.epoch,
  }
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
}
