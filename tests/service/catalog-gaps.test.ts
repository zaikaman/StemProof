import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'

await vi.hoisted(() => {})

vi.mock('../../packages/stellar/src/network.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../packages/stellar/src/network.ts')>()),
  checkNetwork: vi.fn(async () => 1000),
  rpcServer: vi.fn(() => ({ getLatestLedger: vi.fn(async () => ({ sequence: 1000 })) })),
}))
vi.mock('../../apps/workspace-service/src/authNonce.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../apps/workspace-service/src/authNonce.ts')>()),
  consumeVerifiedNonce: vi.fn(async () => false),
  mountAuthNonceRoutes: vi.fn(),
}))

import { studioCatalog } from '../setup/dashboard.ts'
import { catalog, seedDefaultStems } from '../../apps/workspace-service/src/catalog.ts'
import { CATALOG, TESTNET, DEPLOYMENTS } from '../../packages/stellar/src/deployment.ts'

const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<{ grant: { payee: string } }>
const wallet = seeds[0]!.grant.payee

test('trust, readiness, capabilities and filtered stems cover catalog route gaps', async () => {
  const { app, db, sql, storage } = await studioCatalog()
  try {
    expect((await app.request('/ready')).status).toBe(200)

    const caps = await app.request('/api/v2/capabilities')
    expect(caps.headers.get('cache-control')).toBe('no-store')
    for (const [path, profile] of [['v2', TESTNET], ['v3', CATALOG]] as const) {
      const res = await app.request('/api/' + path + '/capabilities', { headers: { 'if-none-match': '*' } })
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const enabled = profile === CATALOG
      expect(await res.json()).toMatchObject({
        networkId: profile.networkId, activeEpoch: profile.epoch, checkoutContract: profile.checkout,
        wasmHash: profile.deploymentWasmHash,
        recoveryEpochs: DEPLOYMENTS.filter(p => p.family === profile.family && p.status === 'recovery-only').map(p => p.epoch),
        features: {
          pqHybrid: enabled, usdcSettlement: enabled, muxedWPayees: enabled, smartAccounts: enabled,
          agentX402: false, confidentialOffers: enabled, zkCompliance: enabled, fleetUpgrade: enabled,
        },
      })
    }

    const runtime = new AbortController()
    const active = catalog(sql, storage, 'http://localhost', CATALOG, { signal: runtime.signal, agentCatalog: true })
    const readCaps = async () => (await active.request('/api/v2/capabilities')).json()
    expect(await readCaps()).toMatchObject({
      features: { agentX402: true }, readiness: { checkout: true },
      policyFingerprint: { policySha256: expect.stringMatching(/^[a-f0-9]{64}$/), firstLedger: CATALOG.firstLedger },
    })
    runtime.abort()
    expect(await readCaps()).toMatchObject({
      readiness: { checkout: false, recovery: false, publish: false }, policyFingerprint: null,
    })

    const trust = await app.request('/api/v2/trust')
    expect(trust.status).toBe(200)
    expect((await trust.json()) as { policy: { networkPassphrase: string } }).toMatchObject({
      policy: { networkPassphrase: expect.any(String) },
    })
    // Second call hits the cached trust policy branch.
    expect((await app.request('/api/v2/trust')).status).toBe(200)

    const filtered = await app.request('/api/v2/stems?q=100%25&limit=1')
    expect(filtered.status).toBe(200)
    const defaultStems = await app.request('/api/v2/stems')
    expect(defaultStems.status).toBe(200)
    const stemsEtag = defaultStems.headers.get('etag')!
    expect((await app.request('/api/v2/stems', { headers: { 'if-none-match': stemsEtag } })).status).toBe(304)

    // Musician profile, dashboard, pagination, and missing musician 404.
    const mus = await app.request('/api/v2/musicians/' + wallet + '?limit=2&offset=0')
    expect(mus.status).toBe(200)
    expect(mus.headers.get('x-total-count')).toBeTruthy()
    const dash = await app.request('/api/v2/musicians/' + wallet + '/dashboard?listingsLimit=1&salesLimit=1')
    expect(dash.status).toBe(200)
    expect((await app.request('/api/v2/musicians/GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF')).status).toBe(404)

    // Seeding an already populated catalog exercises existing-row callbacks.
    await seedDefaultStems(sql, storage)
  } finally {
    await db.close()
  }
}, 30000)

test('report, moderation and profile routes handle malformed bodies without creating data', async () => {
  const { app, db } = await studioCatalog()
  try {
    process.env.REPORT_OPERATORS = wallet
    const headers = { 'content-type': 'application/json' }
    const malformed = { method: 'POST', headers, body: '{not-json' }
    expect((await app.request('/api/v2/reports', malformed)).status).toBe(400)
    expect((await app.request('/api/v2/reports/queue', malformed)).status).toBe(400)
    expect((await app.request('/api/v2/reports/' + randomUUID() + '/close', malformed)).status).toBe(400)
    expect((await app.request('/api/v2/stems/' + randomUUID() + '/report', malformed)).status).toBe(400)
    expect((await app.request('/api/v2/stems/' + randomUUID() + '/unlist', malformed)).status).toBe(400)
    expect((await app.request('/api/v2/musicians/' + wallet, { ...malformed, method: 'PUT' })).status).toBe(400)

    const auth = { nonceId: randomUUID(), signature: 'a'.repeat(128), wallet }
    const valid = (extra: Record<string, unknown> = {}) => ({
      method: 'POST',
      headers,
      body: JSON.stringify({ ...auth, ...extra }),
    })
    for (const response of [
      await app.request('/api/v2/reports', valid()),
      await app.request('/api/v2/reports', valid({ limit: 5, offset: 0 })),
      await app.request('/api/v2/reports/queue', valid()),
      await app.request('/api/v2/reports/queue', valid({ limit: 5 })),
      await app.request('/api/v2/reports/' + randomUUID() + '/close', valid({ resolution: 'Done', internal: 'Notes' })),
      await app.request('/api/v2/stems/' + randomUUID() + '/unlist', valid()),
      await app.request('/api/v2/musicians/' + wallet, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ ...auth, displayName: 'Artist', bio: '', genres: [] }),
      }),
      await app.request('/api/v2/stems/' + randomUUID() + '/report', valid({ statement: 'Issue' })),
    ])
      expect([400, 403]).toContain(response.status)
  } finally {
    delete process.env.REPORT_OPERATORS
    await db.close()
  }
}, 30000)
