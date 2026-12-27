// @vitest-environment node
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TESTNET, ARRANGEMENT, CATALOG, ARRANGEMENT_ASSETS, ARRANGEMENT_V4_SA, HISTORICAL_COMPLIANCE, HISTORICAL_CONFIDENTIAL, HISTORICAL_ARRANGEMENT as previous } from '../../../packages/stellar/src/deployment.ts'

const mocks = vi.hoisted(() => ({
  apps: [] as Array<{
    all: ReturnType<typeof vi.fn>
    route: ReturnType<typeof vi.fn>
    handlers: Record<string, (c: unknown) => unknown>
  }>,
  collectors: [] as Array<{ fetch: ReturnType<typeof vi.fn> }>,
  catalog: vi.fn(),
  hostedReceipts: vi.fn(),
  seedArrangementStems: vi.fn(async () => {}),
  supervisor: vi.fn(() => ({ fetch: vi.fn() })),
  supervisorApp: { fetch: vi.fn() },
  supervisorConfig: vi.fn(() => ({ config: true })),
  readOnChainBudget: vi.fn(),
  readOnChainCampaignInfo: vi.fn(),
  readOnChainDelegate: vi.fn(),
  readOnChainPqKey: vi.fn(),
  pqKeysRoutes: vi.fn((_sql: unknown, _opts: unknown) => ({ fetch: vi.fn() })),
  smartAccountRoutes: vi.fn((_sql: unknown, _opts: unknown) => ({ fetch: vi.fn() })),
}))

vi.mock('../../../packages/stellar/src/smartAccountWallet.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../packages/stellar/src/smartAccountWallet.ts')>()
  return {
    ...original,
    readOnChainBudget: mocks.readOnChainBudget,
    readOnChainCampaignInfo: mocks.readOnChainCampaignInfo,
    readOnChainDelegate: mocks.readOnChainDelegate,
  }
})
vi.mock('../../../packages/stellar/src/pqTx.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../packages/stellar/src/pqTx.ts')>()
  return {
    ...original,
    readOnChainPqKey: mocks.readOnChainPqKey,
  }
})
vi.mock('./pqKeys.ts', () => ({ pqKeysRoutes: mocks.pqKeysRoutes }))
vi.mock('./smartAccounts.ts', () => ({ smartAccountRoutes: mocks.smartAccountRoutes }))

vi.mock('./catalog.ts', () => ({
  catalog: mocks.catalog,
  seedArrangementStems: mocks.seedArrangementStems,
}))
vi.mock('./hostedReceipts.ts', () => ({ hostedReceipts: mocks.hostedReceipts }))
vi.mock('./supervisor.ts', () => ({ supervisor: mocks.supervisor }))
vi.mock('./config.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./config.ts')>()
  return {
    ...original,
    supervisorConfig: mocks.supervisorConfig,
  }
})

import { mountCatalog, verifyOnChainSmartAccount, workspace } from './workspace'

const sql = { sql: true } as never
const storage = { storage: true } as never
const signal = new AbortController().signal

function context(url: string, profile?: string) {
  return {
    req: {
      url,
      raw: new Request(url),
      param: (name: string) => (name === 'profile' ? profile : undefined),
    },
    notFound: () => new Response('not found', { status: 404 }),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.apps = []
  mocks.collectors = []
  mocks.seedArrangementStems.mockResolvedValue(undefined)
  mocks.supervisorConfig.mockReturnValue({ config: true })
  const supervisorApp = { fetch: vi.fn(async () => new Response('supervisor')) }
  mocks.supervisorApp = supervisorApp
  mocks.supervisor.mockReturnValue(supervisorApp)
  mocks.catalog.mockImplementation(() => {
    const handlers: Record<string, (c: unknown) => unknown> = {}
    const app = {
      handlers,
      put: vi.fn(),
      post: vi.fn((path: string, handler: (c: unknown) => unknown) => {
        handlers[path] = handler
      }),
      all: vi.fn((path: string, handler: (c: unknown) => unknown) => {
        handlers[path] = handler
      }),
      route: vi.fn(),
    }
    mocks.apps.push(app)
    return app
  })
  mocks.hostedReceipts.mockImplementation(async () => {
    const collector = { fetch: vi.fn(async (request: Request) => new Response('collector:' + new URL(request.url).pathname)) }
    mocks.collectors.push(collector)
    return collector
  })
})

describe('workspace service composition', () => {
  it('seeds catalogs, mounts v2/v3 routes and dispatches v1 receipt profiles', async () => {
    const app = await workspace(sql, storage, 'https://origin.test', signal)
    expect(mocks.apps[0]!.handlers['/api/v4/auth/nonce']).toBeDefined()
    expect(mocks.seedArrangementStems).toHaveBeenCalledWith(sql, storage)
    expect(mocks.catalog).toHaveBeenNthCalledWith(1, sql, storage, 'https://origin.test')
    expect(mocks.catalog).toHaveBeenNthCalledWith(2, sql, storage, 'https://origin.test', ARRANGEMENT_ASSETS)
    expect(mocks.catalog).toHaveBeenNthCalledWith(3, sql, storage, 'https://origin.test', CATALOG)
    expect(mocks.catalog).toHaveBeenNthCalledWith(4, sql, storage, 'https://origin.test', ARRANGEMENT)
    expect(mocks.catalog).toHaveBeenNthCalledWith(5, sql, storage, 'https://origin.test', previous)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(1, sql, 'https://origin.test', signal, {
      profile: TESTNET.epoch,
      checkout: TESTNET.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(2, sql, 'https://origin.test', signal, {
      profile: ARRANGEMENT_ASSETS.epoch,
      checkout: ARRANGEMENT_ASSETS.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(3, sql, 'https://origin.test', signal, {
      profile: previous.epoch,
      checkout: previous.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(4, sql, 'https://origin.test', signal, {
      profile: ARRANGEMENT.epoch,
      checkout: ARRANGEMENT.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(5, sql, 'https://origin.test', signal, {
      profile: HISTORICAL_COMPLIANCE.epoch,
      checkout: HISTORICAL_COMPLIANCE.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(6, sql, 'https://origin.test', signal, {
      profile: HISTORICAL_CONFIDENTIAL.epoch,
      checkout: HISTORICAL_CONFIDENTIAL.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(7, sql, 'https://origin.test', signal, {
      profile: ARRANGEMENT_V4_SA.epoch,
      checkout: ARRANGEMENT_V4_SA.checkout,
    }, undefined)
    expect(mocks.hostedReceipts).toHaveBeenNthCalledWith(8, sql, 'https://origin.test', signal, {
      profile: CATALOG.epoch,
      checkout: CATALOG.checkout,
    }, undefined)
    expect(mocks.supervisor).toHaveBeenCalledWith(sql, 'https://origin.test', { config: true }, signal, {
      readChainCounters: expect.any(Function),
      networkId: CATALOG.networkId,
    })
    expect(mocks.apps[0]!.route).toHaveBeenCalledWith('/api/v3/supervisor', mocks.supervisorApp)
    expect(app).toBe(mocks.apps[0])

    const handlers = mocks.apps[0]!.handlers
    const arrangements = mocks.apps[2]!
    arrangements.handlers['/x'] = () => {}
    // Give assets/arrangements/historical fetching mock behavior.
    const assetsApp = { fetch: vi.fn(async (request: Request) => new Response('assets:' + new URL(request.url).pathname)) }
    const arrangementApp = { fetch: vi.fn(async (request: Request) => new Response('arrangements:' + new URL(request.url).pathname)) }
    const previousApp = { fetch: vi.fn(async (request: Request) => new Response('previous:' + new URL(request.url).pathname)) }
    const historicalApp = { fetch: vi.fn(async (request: Request) => new Response('historical:' + new URL(request.url).pathname)) }
    // Replace catalog app methods via closures? The route handler uses captured apps' fetch.
    // Since catalog mock returns apps without fetch, add fetch to the captured app objects.
    Object.assign(mocks.apps[1]!, assetsApp)
    Object.assign(mocks.apps[2]!, arrangementApp)
    Object.assign(mocks.apps[3]!, previousApp)
    Object.assign(mocks.apps[4]!, historicalApp)

    // recovery-only legacy/asset mounts expose only recovery routes.
    const assetsRoute = handlers['/api/v4/assets/*']!
    expect((await assetsRoute(context('https://origin.test/api/v4/assets/trust')) as Response).status).toBe(404)
    expect((await assetsRoute(context('https://origin.test/api/v4/assets/stems')) as Response).status).toBe(404)
    expect(
      (
        await assetsRoute(
          context('https://origin.test/api/v4/assets/stems/00000000-0000-0000-0000-000000000000/unlist'),
        ) as Response
      ).status,
    ).toBe(404)
    expect(
      (await assetsRoute(context('https://origin.test/api/v4/assets/api/v4/assets/trust')) as Response).status,
    ).toBe(404)
    expect(await (await assetsRoute(context('https://origin.test/api/v4/assets/auth/nonce')) as Response).text()).toBe(
      'assets:/api/v2/auth/nonce',
    )
    expect(await (await assetsRoute(context('https://origin.test/api/v4/assets/orders?limit=1')) as Response).text()).toBe(
      'assets:/api/v2/orders',
    )
    expect(await (await assetsRoute(context('https://origin.test/api/v4/assets/orders/recover')) as Response).text()).toBe(
      'assets:/api/v2/orders/recover',
    )
    expect(
      await (
        await assetsRoute(
          context('https://origin.test/api/v4/assets/stems/00000000-0000-0000-0000-000000000000/original'),
        ) as Response
      ).text(),
    ).toBe('assets:/api/v2/stems/00000000-0000-0000-0000-000000000000/original')

    const previousRoute = handlers['/api/v3/previous/*']!
    expect((await previousRoute(context('https://origin.test/api/v3/previous/trust')) as Response).status).toBe(404)
    expect((await previousRoute(context('https://origin.test/api/v3/previous/stems')) as Response).status).toBe(404)
    expect(
      (
        await previousRoute(
          context('https://origin.test/api/v3/previous/stems/00000000-0000-0000-0000-000000000000/unlist'),
        ) as Response
      ).status,
    ).toBe(404)
    expect(await (await previousRoute(context('https://origin.test/api/v3/previous/auth/nonce')) as Response).text()).toBe(
      'previous:/api/v2/auth/nonce',
    )
    expect(await (await previousRoute(context('https://origin.test/api/v3/previous/orders?limit=1')) as Response).text()).toBe(
      'previous:/api/v2/orders',
    )
    expect(await (await previousRoute(context('https://origin.test/api/v3/previous/orders/recover')) as Response).text()).toBe(
      'previous:/api/v2/orders/recover',
    )
    expect(
      await (
        await previousRoute(
          context('https://origin.test/api/v3/previous/stems/00000000-0000-0000-0000-000000000000/original'),
        ) as Response
      ).text(),
    ).toBe('previous:/api/v2/stems/00000000-0000-0000-0000-000000000000/original')

    // history route forwards allowed paths and rejects others.
    const history = handlers['/api/v3/history/*']!
    const denied = await history(context('https://origin.test/api/v3/history/unknown'))
    expect((denied as Response).status).toBe(404)
    expect((await history(context('https://origin.test/api/v3/history/trust')) as Response).status).toBe(404)
    expect((await history(context('https://origin.test/api/v3/history/stems')) as Response).status).toBe(404)
    expect(
      (
        await history(
          context('https://origin.test/api/v3/history/stems/00000000-0000-0000-0000-000000000000/unlist'),
        ) as Response
      ).status,
    ).toBe(404)
    const forwarded = await history(context('https://origin.test/api/v3/history/orders?limit=1'))
    expect(await (forwarded as Response).text()).toBe('historical:/api/v2/orders')
    const recovered = await history(context('https://origin.test/api/v3/history/orders/recover'))
    expect(await (recovered as Response).text()).toBe('historical:/api/v2/orders/recover')
    const nonce = await history(context('https://origin.test/api/v3/history/auth/nonce'))
    expect(await (nonce as Response).text()).toBe('historical:/api/v2/auth/nonce')
    const originalAudio = await history(
      context('https://origin.test/api/v3/history/stems/00000000-0000-0000-0000-000000000000/original'),
    )
    expect(await (originalAudio as Response).text()).toBe(
      'historical:/api/v2/stems/00000000-0000-0000-0000-000000000000/original',
    )

    // v3 route rewrites to v2 for arrangements.
    const v3 = handlers['/api/v3/*']!
    const v3Response = await v3(context('https://origin.test/api/v3/stems?slot=0'))
    expect(await (v3Response as Response).text()).toBe('arrangements:/api/v2/stems')

    // v1 receipts route selects default, assets, historical and new collectors.
    const receipts = handlers['/v1/receipts/:profile/*']!
    expect((await receipts(context('https://origin.test/v1/receipts/other/x', 'other')) as Response).status).toBe(404)
    expect(await (await receipts(context('https://origin.test/v1/receipts/p/x', TESTNET.epoch)) as Response).text()).toBe(
      'collector:/v1/receipts/p/x',
    )
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', ARRANGEMENT_ASSETS.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', previous.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', ARRANGEMENT.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', ARRANGEMENT_V4_SA.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(mocks.collectors[0]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[1]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[2]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[3]!.fetch).toHaveBeenCalledTimes(1)
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', HISTORICAL_CONFIDENTIAL.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', HISTORICAL_COMPLIANCE.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(
      await (await receipts(context('https://origin.test/v1/receipts/p/x', CATALOG.epoch)) as Response).text(),
    ).toBe('collector:/v1/receipts/p/x')
    expect(mocks.collectors[6]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[4]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[5]!.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.collectors[7]!.fetch).toHaveBeenCalledTimes(1)
  })

  it('skips demo seeding on mainnet schema-only mode and refuses mainnet seed attempts', async () => {
    await workspace(sql, storage, 'https://mainnet.example.test', signal, {
      network: 'mainnet',
      seed: false,
    })
    expect(mocks.seedArrangementStems).not.toHaveBeenCalled()
    await expect(
      workspace(sql, storage, 'https://mainnet.example.test', signal, {
        network: 'mainnet',
        seed: true,
      }),
    ).rejects.toThrow(/Demo seeding is forbidden on mainnet/)
  })

  it('fails closed when database environment_identity mismatches expected identity', async () => {
    const mismatchSql = vi.fn(async () => [
      {
        deployment_target: 'mainnet',
        network_id: '7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979',
        database_label: 'mainnet.db/main',
        bucket_label: 'mainnet-bucket',
      },
    ]) as unknown as typeof sql
    await expect(
      workspace(mismatchSql, storage, 'https://origin.test', signal, {
        network: 'testnet',
        seed: false,
        identity: {
          network: 'testnet',
          networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
          databaseLabel: 'testnet.db/test',
          bucketLabel: 'testnet-bucket',
        },
      }),
    ).rejects.toThrow(/Environment identity mismatch/)
    expect(mocks.seedArrangementStems).not.toHaveBeenCalled()
  })

  it('mountCatalog preserves method, query and body on active CATALOG prefix and gates recovery-only prefixes', async () => {
    const app = new Hono()
    const echo = async (c: { req: { method: string; path: string; url: string; raw: Request }; json: (v: unknown) => Response }) => {
      const url = new URL(c.req.url)
      const body = c.req.method === 'POST' ? await c.req.raw.text() : ''
      return c.json({ method: c.req.method, path: c.req.path, search: url.search, body })
    }
    const catalogTarget = new Hono()
    catalogTarget.all('/api/v2/*', echo)
    const assetsTarget = new Hono()
    assetsTarget.all('/api/v2/*', echo)
    const previousTarget = new Hono()
    previousTarget.all('/api/v2/*', echo)
    const historyTarget = new Hono()
    historyTarget.all('/api/v2/*', echo)

    mountCatalog(app, '/api/v4/assets/', assetsTarget, ARRANGEMENT_ASSETS)
    mountCatalog(app, '/api/v3/previous/', previousTarget, ARRANGEMENT)
    mountCatalog(app, '/api/v3/history/', historyTarget, previous)
    mountCatalog(app, '/api/v3/', catalogTarget, CATALOG)

    const id = '00000000-0000-0000-0000-000000000000'
    expect(await (await app.request('https://origin.test/api/v3/trust')).json()).toEqual({
      method: 'GET', path: '/api/v2/trust', search: '', body: '',
    })
    expect(await (await app.request('https://origin.test/api/v3/stems?slot=0')).json()).toEqual({
      method: 'GET', path: '/api/v2/stems', search: '?slot=0', body: '',
    })
    expect(
      await (
        await app.request(`https://origin.test/api/v3/stems/${id}/unlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"ok":true}',
        })
      ).json(),
    ).toEqual({
      method: 'POST', path: `/api/v2/stems/${id}/unlist`, search: '', body: '{"ok":true}',
    })
    for (const prefix of ['/api/v4/assets/', '/api/v3/previous/', '/api/v3/history/']) {
      expect((await app.request(`https://origin.test${prefix}trust`)).status).toBe(404)
      expect((await app.request(`https://origin.test${prefix}stems`)).status).toBe(404)
      expect((await app.request(`https://origin.test${prefix}stems/${id}/unlist`, { method: 'POST' })).status).toBe(404)
      expect(await (await app.request(`https://origin.test${prefix}auth/nonce`, { method: 'POST', body: '{}' })).json()).toEqual({
        method: 'POST', path: '/api/v2/auth/nonce', search: '', body: '{}',
      })
      expect(await (await app.request(`https://origin.test${prefix}orders?limit=1`)).json()).toEqual({
        method: 'GET', path: '/api/v2/orders', search: '?limit=1', body: '',
      })
      expect(await (await app.request(`https://origin.test${prefix}orders/recover`, { method: 'POST', body: '{}' })).json()).toEqual({
        method: 'POST', path: '/api/v2/orders/recover', search: '', body: '{}',
      })
      expect(await (await app.request(`https://origin.test${prefix}stems/${id}/original`, { method: 'POST', body: '{}' })).json()).toEqual({
        method: 'POST', path: `/api/v2/stems/${id}/original`, search: '', body: '{}',
      })
    }
  })

  it('verifyOnChainSmartAccount checks budgetCap, maxPerOrder, rootPubkeyHex, expiresAt, campaignId, and credentialId', async () => {
    const expiresSec = 1_900_000_000n
    const expected = {
      asset: CATALOG.nativeSac,
      budgetCap: '15000000',
      maxPerOrder: '10000000',
      rootPubkeyHex: '04' + 'a'.repeat(128),
      expiresAt: new Date(Number(expiresSec) * 1000).toISOString(),
      campaignId: '1'.repeat(64),
      ownerPasskeyId: 'cred-1',
    }
    const matchingBudget = { cap: 15_000_000n, spent: 0n, maxPerOrder: 10_000_000n }
    const matchingInfo = {
      rootPubkeyHex: expected.rootPubkeyHex,
      credentialId: expected.ownerPasskeyId,
      campaignId: expected.campaignId,
      expiresAt: expiresSec,
    }
    mocks.readOnChainBudget.mockResolvedValue(matchingBudget)
    mocks.readOnChainCampaignInfo.mockResolvedValue(matchingInfo)
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(true)

    mocks.readOnChainBudget.mockResolvedValue({ ...matchingBudget, cap: 99_000_000n })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainBudget.mockResolvedValue({ ...matchingBudget, maxPerOrder: 15_000_000n })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainBudget.mockResolvedValue(null)
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainBudget.mockResolvedValue(matchingBudget)
    mocks.readOnChainCampaignInfo.mockResolvedValue({ ...matchingInfo, rootPubkeyHex: '04' + 'b'.repeat(128) })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockResolvedValue({ ...matchingInfo, expiresAt: expiresSec + 1n })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockResolvedValue({ ...matchingInfo, campaignId: '2'.repeat(64) })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockResolvedValue({ ...matchingInfo, credentialId: 'cred-other' })
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockResolvedValue(null)
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockRejectedValue(new Error('rpc down'))
    expect(await verifyOnChainSmartAccount('CTEST', expected, CATALOG)).toBe(false)

    mocks.readOnChainCampaignInfo.mockResolvedValue(matchingInfo)
    expect(await verifyOnChainSmartAccount('CTEST', { ...expected, expiresAt: 'not-a-date' }, CATALOG)).toBe(false)
  })

  it('mounts /api/v4/pq-keys and /api/v4/smart-accounts on unified CATALOG', async () => {
    await workspace(sql, storage, 'https://origin.test', signal)
    expect(mocks.pqKeysRoutes).toHaveBeenCalledTimes(1)
    const pqOpts = mocks.pqKeysRoutes.mock.calls[0]![1] as {
      scope: { networkId: string; epoch: string }
      contractId: string
      verifyOnChain: (owner: string, keyId: string, expectedHex: string) => Promise<boolean>
    }
    expect(pqOpts.contractId).toBe(CATALOG.checkout)
    expect(pqOpts.scope.epoch).toBe(CATALOG.epoch)

    const owner = 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN'
    const keyId = 'ab'.repeat(32)
    mocks.readOnChainPqKey.mockResolvedValueOnce('11'.repeat(1312))
    expect(await pqOpts.verifyOnChain(owner, keyId, '11'.repeat(1312))).toBe(true)
    expect(mocks.readOnChainPqKey).toHaveBeenLastCalledWith(owner, keyId, CATALOG)
    mocks.readOnChainPqKey.mockResolvedValueOnce('22'.repeat(1312))
    expect(await pqOpts.verifyOnChain(owner, keyId, '11'.repeat(1312))).toBe(false)
    mocks.readOnChainPqKey.mockRejectedValueOnce(new Error('rpc down'))
    expect(await pqOpts.verifyOnChain(owner, keyId, '11'.repeat(1312))).toBe(false)

    const saOpts = mocks.smartAccountRoutes.mock.calls[0]![1] as {
      scope: { epoch: string }
      verifyOnChainAccount: (id: string, expected: unknown) => Promise<boolean>
      verifyOnChainDelegate: (id: string, pubkey: string, active: boolean) => Promise<boolean>
    }
    expect(saOpts.scope.epoch).toBe(CATALOG.epoch)
    mocks.readOnChainBudget.mockResolvedValueOnce(null)
    mocks.readOnChainCampaignInfo.mockResolvedValueOnce(null)
    expect(await saOpts.verifyOnChainAccount('CTEST', {
      asset: CATALOG.nativeSac,
      budgetCap: '10',
      maxPerOrder: '10',
      rootPubkeyHex: '04' + 'a'.repeat(128),
      expiresAt: new Date(1_900_000_000_000).toISOString(),
      campaignId: '1'.repeat(64),
      ownerPasskeyId: 'cred',
    })).toBe(false)
    mocks.readOnChainDelegate.mockResolvedValueOnce({ active: true })
    expect(await saOpts.verifyOnChainDelegate('CTEST', '22'.repeat(32), true)).toBe(true)
    mocks.readOnChainDelegate.mockRejectedValueOnce(new Error('rpc down'))
    expect(await saOpts.verifyOnChainDelegate('CTEST', '22'.repeat(32), true)).toBe(false)
  })
})
