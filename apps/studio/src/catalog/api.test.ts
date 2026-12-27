import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import type { PayoutWallet } from '@stemproof/stellar'
import { CATALOG as ARRANGEMENT, TESTNET } from '../../../../packages/stellar/src/deployment'
import {
  EMPTY_PAYLOAD_DIGEST,
  assertListed,
  authorize,
  authorizeUnlist,
  createReviewLink,
  download,
  enc,
  filterStemsLocally,
  getDashboard,
  getMusicianProfile,
  hex,
  history,
  issue,
  listProducerReviews,
  publish,
  record,
  recordOrder,
  recoverOrderWithProof,
  request,
  requestWithMeta,
  revokeReviewLink,
  searchStems,
  seconds,
  unlistStem,
  updateMusicianProfile,
  utc,
  type Stem,
  type StemFilter,
} from './api'

const originalFetch = globalThis.fetch
const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<Record<string, unknown>>
const stems = seeds.map(s => ({
  ...s,
  id: String(s.grantSignature),
  seeded: true,
  active: true,
  frames: 720_000,
})) as unknown as Stem[]
const wallet = {
  account: 'G' + 'A'.repeat(55),
  signMessage: vi.fn(async (message: string) => 'signed:' + message),
  signApproval: vi.fn(),
  sign: vi.fn(),
} as unknown as PayoutWallet

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    return handler(url, init ?? {})
  }) as unknown as typeof fetch
  return calls
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

describe('catalog request helpers', () => {
  test('parses metadata headers and reports response errors', async () => {
    let calls = mockFetch(() => json({ ok: true }, 200, { 'X-Total-Count': '12', 'X-Has-More': '1' }))
    expect(await requestWithMeta('stems')).toEqual({ data: { ok: true }, totalCount: 12, hasMore: true })
    expect(calls[0]!.url).toBe('/api/v2/stems')
    expect(calls[0]!.init.method).toBeUndefined()

    calls = mockFetch(() => json({ ok: true }, 200, { 'X-Total-Count': 'x', 'X-Has-More': '0' }))
    expect(await requestWithMeta('stems', 'body', 'PUT', '/api/v3/'))
      .toEqual({ data: { ok: true }, totalCount: null, hasMore: false })
    expect(calls[0]!.url).toBe('/api/v3/stems')
    expect(calls[0]!.init).toMatchObject({ method: 'PUT', body: 'body', cache: 'no-store', credentials: 'omit', redirect: 'error' })

    mockFetch(() => json({ ok: true }, 200, { 'X-Total-Count': '3', 'X-Has-More': 'yes' }))
    expect((await requestWithMeta('stems')).hasMore).toBeNull()
    mockFetch(() => json({ ok: true }))
    expect(await request('stems')).toEqual({ ok: true })

    const cases: Array<[number, string, string]> = [
      [403, 'stems', 'Wallet authorization failed.'],
      [400, 'stems', 'Check the submitted details'],
      [413, 'reviews', 'Review too large.'],
      [413, 'stems', 'Upload exceeds 24 MiB.'],
      [409, 'permissions', 'This request is pending'],
      [409, 'sync/open', 'passphrase-protected copy'],
      [409, 'stems', 'This record already exists'],
      [500, 'stems', 'Catalog unavailable.'],
    ]
    for (const [status, path, message] of cases) {
      mockFetch(() => new Response('{}\n', { status, headers: { 'Content-Type': 'application/json' } }))
      await expect(request(path)).rejects.toThrow(message)
    }
    mockFetch(() => new Response('text', { status: 200, headers: { 'Content-Type': 'text/plain' } }))
    await expect(request('stems')).rejects.toThrow('Catalog unavailable.')
  })

  test('encodes data, errors and UTC values consistently', () => {
    expect(enc({ a: 1 })).toEqual(new TextEncoder().encode('{"a":1}'))
    expect(hex(new Uint8Array([0, 15, 255]))).toBe('000fff')
    expect(issue(new Error('broken'))).toBe('broken')
    expect(issue('broken')).toBe('Could not validate the signed evidence.')
    expect(utc(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02T03:04')
    expect(seconds('2026-01-02T03:04')).toBe(String(Date.UTC(2026, 0, 2, 3, 4) / 1000))
  })

  test('downloads files through a temporary link', () => {
    const click = vi.fn()
    const revoke = vi.fn()
    const links: Array<{ href: string; download: string; click: () => void }> = []
    vi.stubGlobal('document', {
      createElement: () => {
        const link = { href: '', download: '', click }
        links.push(link)
        return link
      },
    })
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: revoke })
    vi.useFakeTimers()
    try {
      download('one.bin', new Blob(['x']))
      download('two.bin', new Uint8Array([1, 2]))
      download('three.bin', new Uint8Array([3]).buffer)
      expect(links.map(l => l.download)).toEqual(['one.bin', 'two.bin', 'three.bin'])
      expect(click).toHaveBeenCalledTimes(3)
      vi.advanceTimersByTime(30000)
      expect(revoke).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('stem filtering', () => {
  test('filters every field and combines text and inactive rules', () => {
    const all = filterStemsLocally(stems, {})
    expect(all.length).toBe(stems.length)
    expect(filterStemsLocally([{ ...stems[0]!, active: false, grant: { ...stems[0]!.grant, payee: wallet.account } }], { payee: wallet.account })).toHaveLength(0)
    expect(filterStemsLocally([{ ...stems[0]!, active: false, grant: { ...stems[0]!.grant, payee: wallet.account } }], { payee: wallet.account, includeInactive: true })).toHaveLength(1)
    expect(filterStemsLocally(stems, { slot: stems[0]!.grant.slot }).every(s => s.grant.slot === stems[0]!.grant.slot)).toBe(true)
    const genre = stems.find(s => s.genre)?.genre ?? 'Electronic'
    expect(filterStemsLocally(stems, { genre: '  ' + genre.toUpperCase() + ' ' }).length).toBeGreaterThan(0)
    expect(filterStemsLocally(stems, { genre: 'NoSuchGenre' })).toEqual([])
    const withBpm = stems.find(s => typeof s.bpm === 'number')!
    expect(filterStemsLocally(stems, { bpmMin: withBpm.bpm! }).length).toBeGreaterThan(0)
    expect(filterStemsLocally(stems, { bpmMax: withBpm.bpm! }).length).toBeGreaterThan(0)
    expect(filterStemsLocally([{ ...stems[0]!, bpm: null }], { bpmMin: 1 })).toEqual([])
    const withoutBpm = { ...stems[0]! }
    delete withoutBpm.bpm
    expect(filterStemsLocally([withoutBpm], { bpmMax: 200 })).toEqual([])
    const keyed = stems.find(s => s.musicalKey)!
    expect(filterStemsLocally(stems, { key: keyed.musicalKey!.toLowerCase() }).some(s => s.id === keyed.id)).toBe(true)
    expect(filterStemsLocally([{ ...stems[0]!, musicalKey: null }], { key: 'C' })).toEqual([])
    const price = stems.map(s => BigInt(s.grant.minPrice)).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)[0]!
    const under = filterStemsLocally(stems, { priceMax: String(price) })
    expect(under.length).toBeGreaterThan(0)
    expect(under.every(s => BigInt(s.grant.minPrice) <= price)).toBe(true)
    expect(filterStemsLocally(stems, { flags: 1 }).every(s => (s.grant.allowedFlags & 1) === 1)).toBe(true)
    expect(filterStemsLocally(stems, { payee: stems[0]!.grant.payee }).every(s => s.grant.payee === stems[0]!.grant.payee)).toBe(true)
    expect(filterStemsLocally(stems, { q: ' ' + stems[0]!.title.slice(0, 3) + ' ' }).some(s => s.id === stems[0]!.id)).toBe(true)
    expect(filterStemsLocally(stems, { q: 'definitely-no-match' })).toEqual([])
    expect(filterStemsLocally([{ ...stems[0]!, tags: ['tag-one'] }], { q: 'tag-one' })).toHaveLength(1)
    const emptyFilter: StemFilter = {}
    expect(filterStemsLocally(stems, emptyFilter)).toHaveLength(stems.length)
  })
})

describe('wallet authorization and catalog mutations', () => {
  const origin = 'http://localhost:3000'
  const expiresAt = '2099-01-01T00:00:00Z'
  const makeChallenge = (
    action: string,
    resourceId: string,
    nonce: string,
    deployment: { networkId: string; epoch: string } = TESTNET,
    payloadDigest = EMPTY_PAYLOAD_DIGEST,
  ) =>
    [
      'StemProof: authorize v2',
      'origin=' + origin,
      'network=' + deployment.networkId,
      'epoch=' + deployment.epoch,
      'wallet=' + wallet.account,
      'action=' + action,
      'resource=' + resourceId,
      'payload=' + payloadDigest,
      'nonceId=00000000-0000-4000-8000-000000000001',
      'nonce=' + nonce,
      'expiresAt=' + expiresAt,
    ].join('\n')

  test('authorizes signed SEP-53 v2 challenges and rejects invalid ones', async () => {
    vi.stubGlobal('location', { origin })
    const nonce = 'a'.repeat(64)
    const nonceId = '00000000-0000-4000-8000-000000000001'
    const challengeText = makeChallenge('unlist_stem', 'stem-1', nonce)
    let calls = mockFetch(() => json({ nonceId, nonce, expiresAt, challengeText }))
    const proof = await authorizeUnlist(wallet, 'stem-1')
    expect(proof).toEqual({ nonceId, signature: 'signed:' + challengeText })
    expect(calls[0]!.url).toBe('/api/v2/auth/nonce')

    mockFetch(() => json({ nonceId, nonce: 'short', expiresAt, challengeText }))
    await expect(authorize(wallet, 'unlist_stem', 'stem-1')).rejects.toThrow('Invalid wallet challenge.')
    mockFetch(() => json({ nonceId, nonce, expiresAt, challengeText: 'wrong' }))
    await expect(authorize(wallet, 'unlist_stem', 'stem-1')).rejects.toThrow('Invalid wallet challenge.')
    mockFetch(() => json({ nonceId, nonce, expiresAt: '2020-01-01T00:00:00Z', challengeText }))
    await expect(authorize(wallet, 'unlist_stem', 'stem-1')).rejects.toThrow('Invalid wallet challenge.')
  })

  test('unlists, updates profiles, checks listings, publishes and records orders', async () => {
    vi.stubGlobal('location', { origin })
    const nonce = 'b'.repeat(64)
    const nonceId = '00000000-0000-4000-8000-000000000001'
    const challengeText = makeChallenge('unlist_stem', 'stem-1', nonce, ARRANGEMENT)
    let calls = mockFetch((url) => {
      if (url.endsWith('/auth/nonce')) return json({ nonceId, nonce, expiresAt, challengeText })
      return json({ id: 'published-1' })
    })
    await unlistStem(wallet, 'stem-1', true)
    expect(calls.some(c => c.url === '/api/v3/auth/nonce')).toBe(true)
    expect(calls.some(c => c.url === '/api/v3/stems/stem-1/unlist')).toBe(true)

    const challengeText2 = makeChallenge('update_profile', wallet.account, nonce, TESTNET)
    calls = mockFetch((url) => {
      if (url.endsWith('/auth/nonce')) return json({ nonceId, nonce, expiresAt, challengeText: challengeText2 })
      return json({ ok: true })
    })
    await updateMusicianProfile(wallet, { displayName: 'Artist', bio: 'Bio', genres: ['Jazz'] })
    expect(calls.some(c => c.url === '/api/v2/musicians/' + wallet.account && c.init.method === 'PUT')).toBe(true)

    mockFetch(() => json(stems))
    await assertListed(stems)
    await expect(assertListed([{ ...stems[0]!, grantSignature: '0'.repeat(128) }]))
      .rejects.toThrow('is no longer listed. Choose another Drums recording.')

    calls = mockFetch(() => json({ id: 'published-1' }))
    const meta = { title: 'T', artistName: 'A', agreement: 'terms', grant: stems[0]!.grant, grantSignature: stems[0]!.grantSignature }
    expect(await publish(meta as never, new Uint8Array([1]))).toBe('published-1')
    expect(calls[0]!.url).toBe('/api/v2/stems')
    expect(calls[0]!.init.body).toBeInstanceOf(FormData)

    calls = mockFetch(() => json({ ok: true }))
    await record({} as never, 'tx', ['s'])
    await history(wallet.account)
    expect(calls[0]!.url).toBe('/api/v2/orders')
    expect(calls[1]!.url).toBe('/api/v2/orders?payer=' + encodeURIComponent(wallet.account))
  })

  test('covers searchStems, getMusicianProfile, getDashboard, recordOrder, recoverOrderWithProof, and review links', async () => {
    vi.stubGlobal('location', { origin, protocol: 'http:', hostname: 'localhost' })
    const caps = {
      network: TESTNET.network, networkId: TESTNET.networkId, nativeSac: TESTNET.nativeSac,
      profile: TESTNET.epoch,
      checkout: TESTNET.checkout,
      deploymentWasmHash: TESTNET.deploymentWasmHash,
    }
    mockFetch((url) => {
      if (url.includes('/capabilities')) return json(caps)
      if (url.includes('/musicians/') && url.includes('/dashboard')) return json({ wallet: wallet.account, listings: [] })
      if (url.includes('/musicians/G404')) return json({ error: 'not found' }, 404)
      if (url.includes('/musicians/G500')) return new Response('err', { status: 500 })
      if (url.includes('/musicians/')) return json({ profile: { wallet: wallet.account }, stems: [], stats: {} })
      return json(stems)
    })
    expect(await searchStems({ slot: 0, genre: 'Rock', bpmMin: 80, bpmMax: 140, key: 'C', priceMax: '100', flags: 1, payee: 'G1', q: 'x', includeInactive: true })).toHaveLength(stems.length)
    expect(await searchStems({})).toHaveLength(stems.length)
    expect((await getMusicianProfile(wallet.account)).profile.wallet).toBe(wallet.account)
    await expect(getMusicianProfile('G404')).rejects.toThrow(/not found/i)
    await expect(getMusicianProfile('G500')).rejects.toThrow(/unavailable/i)
    expect((await getDashboard(wallet.account, true)).wallet).toBe(wallet.account)

    // recordOrder & recoverOrderWithProof all status branches
    const p = { networkId: 'n', checkout: 'c', nativeSac: 's', orderId: 'o', payer: wallet.account, items: [] } as never
    mockFetch(() => json({ txHash: 't1', ledger: 10 }))
    expect(await recordOrder(p, 't1', ['s1'])).toEqual({ txHash: 't1', ledger: 10 })
    mockFetch(() => json({ error: 'Order conflict' }, 409))
    await expect(recordOrder(p, 't1', ['s1'])).rejects.toThrow(/Order conflict/)
    mockFetch(() => json({ error: 'Transaction failed' }, 409))
    await expect(recordOrder(p, 't1', ['s1'])).rejects.toThrow(/Transaction failed/)
    mockFetch(() => json({ error: 'Pending' }, 409))
    await expect(recordOrder(p, 't1', ['s1'])).rejects.toThrow(/Pending/)
    mockFetch(() => json({ error: 'Bad' }, 400))
    await expect(recordOrder(p, 't1', ['s1'])).rejects.toThrow(/Bad/)
    mockFetch(() => new Response('err', { status: 502 }))
    await expect(recordOrder(p, 't1', ['s1'])).rejects.toThrow(/Catalog unavailable/)

    mockFetch(() => json({ txHash: 't2', ledger: 11 }))
    expect(await recoverOrderWithProof(p, 't2', ['s1'], new Uint8Array([1]))).toEqual({ txHash: 't2', ledger: 11 })
    mockFetch(() => json({ error: 'Order conflict' }, 409))
    await expect(recoverOrderWithProof(p, 't2', ['s1'], new Uint8Array([1]))).rejects.toThrow(/Order conflict/)
    mockFetch(() => json({ error: 'Rejected' }, 409))
    await expect(recoverOrderWithProof(p, 't2', ['s1'], new Uint8Array([1]))).rejects.toThrow(/Rejected/)
    mockFetch(() => json({ error: 'Too big' }, 413))
    await expect(recoverOrderWithProof(p, 't2', ['s1'], new Uint8Array([1]))).rejects.toThrow(/Too big/)
    mockFetch(() => new Response('err', { status: 500 }))
    await expect(recoverOrderWithProof(p, 't2', ['s1'], new Uint8Array([1]))).rejects.toThrow(/Catalog unavailable/)

    // Review links
    const nonce = 'c'.repeat(64)
    const nonceId = '00000000-0000-4000-8000-000000000001'
    mockFetch((url, init) => {
      if (url.endsWith('/auth/nonce')) {
        const body = JSON.parse(new TextDecoder().decode(init.body as Uint8Array)) as { action: string; resourceId: string }
        return json({ nonceId, nonce, expiresAt, challengeText: makeChallenge(body.action, body.resourceId, nonce) })
      }
      if (url.endsWith('/revoke')) return json({ revoked: true })
      if (url.endsWith('/list')) return json([])
      return json({ id: 'rev-1' })
    })
    expect((await createReviewLink(wallet, {
      projectTitle: 'P',
      campaignLabel: 'C',
      expiresInHours: 24,
      versions: [{ versionNumber: 1, label: 'v1', notes: '', recipeHex: '00', durationSeconds: 1, wav: new Blob(['w']) }],
    })).id).toBe('rev-1')
    expect(await listProducerReviews(wallet)).toEqual([])
    expect(await revokeReviewLink(wallet, 'rev-1')).toEqual({ revoked: true })
  })
})
