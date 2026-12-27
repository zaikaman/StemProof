// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import type { PayoutWallet } from '@stemproof/stellar'
import {
  TESTNET,
  audio,
  getDashboard,
  getMusicianProfile,
  list,
  originals,
  publisherOriginal,
  searchStems,
  type Stem,
} from './api'

const originalFetch = globalThis.fetch
const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<Record<string, unknown>>
const wallet = {
  account: 'G' + 'A'.repeat(55),
  signMessage: vi.fn(async (message: string) => 'signed:' + message),
} as unknown as PayoutWallet

type Handler = (url: string, init: RequestInit) => Response | Promise<Response> | undefined

function serveFixtures(url: string): Response | undefined {
  if (url.includes('stemproof_bg.wasm')) {
    return new Response(readFileSync('generated/stemproof_bg.wasm'), {
      status: 200, headers: { 'content-type': 'application/octet-stream' },
    })
  }
  const marker = url.indexOf('/examples/')
  if (marker >= 0) {
    const path = decodeURIComponent(url.slice(marker + '/examples/'.length))
    return new Response(readFileSync('fixtures/' + path), { status: 200 })
  }
  return undefined
}

function installFetch(handler: Handler) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const request = init ?? {}
    calls.push({ url, init: request })
    const handled = handler(url, request) ?? serveFixtures(url)
    if (handled) return handled
    return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
  }) as unknown as typeof fetch
  return calls
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  })
}

function setLocation(protocol: string, hostname = 'localhost') {
  vi.stubGlobal('location', { protocol, hostname, origin: protocol + '//' + hostname })
}

const capabilitiesBody = {
  network: TESTNET.network, networkId: TESTNET.networkId, nativeSac: TESTNET.nativeSac,
  profile: TESTNET.epoch,
  checkout: TESTNET.checkout,
  deploymentWasmHash: TESTNET.deploymentWasmHash,
}

const authNonce = (init: RequestInit) => {
  const raw = init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init.body)
  const body = JSON.parse(raw) as { action: string; resourceId: string; wallet: string; payloadDigest?: string; deploymentEpoch?: string }
  const nonceId = '00000000-0000-4000-8000-000000000001'
  const nonce = 'a'.repeat(64)
  const expiresAt = '2099-01-01T00:00:00Z'
  const challengeText = [
    'StemProof: authorize v2',
    'origin=' + location.origin,
    'network=' + TESTNET.networkId,
    'epoch=' + (body.deploymentEpoch ?? TESTNET.epoch),
    'wallet=' + body.wallet,
    'action=' + body.action,
    'resource=' + body.resourceId,
    'payload=' + (body.payloadDigest ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'),
    'nonceId=' + nonceId,
    'nonce=' + nonce,
    'expiresAt=' + expiresAt,
  ].join('\n')
  return json({ nonceId, nonce, expiresAt, challengeText })
}

function previewStem(index = 0): Stem {
  return {
    ...seeds[index]!,
    id: String(seeds[index]!.grantSignature),
    seeded: true,
    active: true,
    frames: 720_000,
  } as unknown as Stem
}

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('offline catalog previews', () => {
  test('lists, searches and filters seeded previews without an API', async () => {
    setLocation('file:')
    installFetch(() => undefined)
    const all = await list()
    expect(all.length).toBe(seeds.length)
    expect(all[0]!.seeded).toBe(true)
    expect(all[0]!.id).toBe(String(seeds[0]!.grantSignature))
    expect(all[0]!.frames).toBe(720_000)

    const filtered = await searchStems({ slot: 0, q: 'Tight' })
    expect(filtered.every(stem => stem.grant.slot === 0)).toBe(true)
    expect(filtered.some(stem => stem.title === 'Tight Kit')).toBe(true)
    await expect(searchStems({ slot: 99 })).resolves.toEqual([])

    const payee = (seeds[0]!.grant as { payee: string }).payee
    const profile = await getMusicianProfile(payee) as {
      stems: Array<{ grant: { payee: string }; artistName: string }>
      profile: { wallet: string; displayName: string; genres: string[] }
      stats: { activeCount: number; totalSalesCount: number }
    }
    expect(profile.stems.length).toBeGreaterThan(0)
    expect(profile.stems.every(stem => stem.grant.payee === payee)).toBe(true)
    expect(profile.profile.wallet).toBe(payee)
    expect(profile.profile.displayName).toBe(profile.stems[0]!.artistName)
    expect(profile.profile.genres.length).toBeGreaterThan(0)
    expect(profile.stats).toEqual({ activeCount: profile.stems.length, totalSalesCount: 0 })
    await expect(getMusicianProfile('G' + 'Z'.repeat(55))).rejects.toThrow('Musician profile not found.')

    setLocation('file:', 'localhost')
    await expect(getDashboard('G' + 'Z'.repeat(55))).rejects.toThrow('Local catalog unavailable. Restart pnpm dev, then retry.')
    setLocation('file:', 'example.test')
    await expect(getDashboard('G' + 'Z'.repeat(55))).rejects.toThrow('Connect to the Testnet catalog to load your dashboard.')
  })
})

describe('remote catalog requests', () => {
  test('reads capabilities, falls back locally on local 404 and rejects mismatches', async () => {
    setLocation('http:')
    const responses: Array<Response | undefined> = []
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v2/capabilities')) return responses.shift()
      if (url.endsWith('/api/v2/stems')) return json([previewStem()])
      if (url.includes('/api/v2/stems?')) return json([previewStem()])
      return undefined
    })
    responses.push(json({ error: 'missing' }, 404))
    const local = await searchStems({ slot: 0 })
    expect(local.length).toBeGreaterThan(0)
    expect(calls.some(c => c.url.endsWith('/api/v2/capabilities'))).toBe(true)

    responses.push(json({ ...capabilitiesBody, profile: 'wrong' }))
    await expect(list(true)).rejects.toThrow('Testnet deployment mismatch.')

    responses.push(new Response('down', { status: 500, headers: { 'Content-Type': 'application/json' } }))
    await expect(list(true)).rejects.toThrow('Catalog unavailable.')
  })

  test('lists remote stems, caches them and sends search parameters', async () => {
    setLocation('http:')
    let stemRequests = 0
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v2/capabilities')) return json(capabilitiesBody)
      if (url === '/api/v2/stems') {
        stemRequests++
        return json([previewStem()])
      }
      if (url.startsWith('/api/v2/stems?')) return json([previewStem()])
      if (url.includes('/api/v2/musicians/') || url.includes('/api/v3/musicians/')) {
        if (url.endsWith('/dashboard')) return json({ wallet: 'w', listings: [], bestSellers: [], totalEarnedStroops: '0', totalSalesCount: 0, sales: [], profile: {} })
        if (url.includes('missing')) return json({}, 404)
        if (url.includes('badjson')) return new Response('text', { status: 200, headers: { 'Content-Type': 'text/plain' } })
        return json({ profile: { wallet: 'w', displayName: 'D', bio: 'B', genres: [], updatedAt: null }, stems: [], stats: { activeCount: 0, totalSalesCount: 0 } })
      }
      return undefined
    })
    await list(true)
    const remote = await list()
    expect(remote).toHaveLength(1)
    expect(stemRequests).toBe(1)
    await list(true)
    expect(stemRequests).toBe(2)
    expect(calls.filter(c => c.url === '/api/v2/stems').length).toBe(2)

    await searchStems({
      slot: 1, genre: ' Jazz ', bpmMin: 80, bpmMax: 120, key: 'C', priceMax: '100',
      flags: 3, payee: 'payee', q: ' drums ', includeInactive: true,
    })
    const search = calls.find(c => c.url.startsWith('/api/v2/stems?'))!
    expect(search.url).toContain('slot=1')
    expect(search.url).toContain('genre=Jazz')
    expect(search.url).toContain('bpmMin=80')
    expect(search.url).toContain('bpmMax=120')
    expect(search.url).toContain('key=C')
    expect(search.url).toContain('priceMax=100')
    expect(search.url).toContain('flags=3')
    expect(search.url).toContain('payee=payee')
    expect(search.url).toContain('q=drums')
    expect(search.url).toContain('includeInactive=1')

    await searchStems({ flags: 0, genre: '  ', key: ' ', payee: ' ', q: ' ', includeInactive: true })
    expect(calls.filter(c => c.url.startsWith('/api/v2/stems?'))).toHaveLength(1)

    const profile = await getMusicianProfile('addr')
    expect(profile.profile.displayName).toBe('D')
    await expect(getMusicianProfile('missing')).rejects.toThrow('Musician profile not found.')
    await expect(getMusicianProfile('badjson')).rejects.toThrow('Catalog unavailable. Check your connection and retry.')

    expect(await getDashboard('addr', true)).toMatchObject({ wallet: 'w' })
    expect(calls.some(c => c.url === '/api/v3/musicians/addr/dashboard')).toBe(true)
    expect(await getDashboard('addr')).toMatchObject({ wallet: 'w' })
    expect(calls.some(c => c.url === '/api/v2/musicians/addr/dashboard')).toBe(true)
  })
})

describe('audio originals and preview cache', () => {
  test('loads, caches and validates seeded recordings', async () => {
    setLocation('file:')
    installFetch(() => undefined)
    const stem = previewStem(0)
    const first = await audio(stem)
    expect(first.frames).toBeGreaterThan(0)
    expect(first.pcm).toBeInstanceOf(Uint8Array)
    expect(await audio(stem)).toBe(first)

    await expect(audio({ ...stem, id: 'bad-grant', grant: { ...stem.grant, networkId: 'bad' } }))
      .rejects.toThrow('Invalid standing grant.')

    setLocation('http:')
    installFetch((url) => {
      if (url.endsWith('/api/v2/capabilities')) return json(capabilitiesBody)
      if (url.includes('/preview?source=')) return new Response('missing', { status: 404 })
      return undefined
    })
    const remote = { ...previewStem(1), id: 'different-id' }
    await expect(audio(remote)).rejects.toThrow('Recording unavailable.')

    installFetch((url, init) => {
      if (url.endsWith('/api/v2/capabilities')) return json(capabilitiesBody)
      if (url.endsWith('/auth/nonce')) return authNonce(init)
      if (url.endsWith('/original') && init.method === 'POST') return new Response(readFileSync('fixtures/audio/drums.wav'), { status: 200 })
      if (url.includes('/preview?source=')) return new Response(readFileSync('fixtures/audio/drums.wav'), { status: 200 })
      return undefined
    })
    const mismatch = { ...remote, frames: 1 }
    await expect(audio(mismatch)).rejects.toThrow('Recording length mismatch.')

    const payeeStem = previewStem(0)
    await expect(publisherOriginal(payeeStem, { ...wallet, account: 'L' } as PayoutWallet))
      .rejects.toThrow('Reconnect the publishing wallet.')
    const published = await publisherOriginal(payeeStem, { ...wallet, account: payeeStem.grant.payee } as PayoutWallet)
    expect(published.frames).toBe(720_000)
  })

  test('unlocks originals for the paying wallet and validates settlement bindings', async () => {
    setLocation('http:')
    const calls = installFetch((url, init) => {
      if (url.endsWith('/api/v2/capabilities')) return json(capabilitiesBody)
      if (url.endsWith('/auth/nonce')) return authNonce(init)
      if (url.endsWith('/original') && init.method === 'POST') {
        const seed = seeds.find(s => url.includes(String(s.grantSignature)))
        return new Response(readFileSync('fixtures/' + (seed?.audio ?? 'audio/drums.wav')), { status: 200 })
      }
      return undefined
    })
    const distinct = [previewStem(0), previewStem(1), previewStem(2)]
    const purchase = {
      payer: wallet.account,
      orderId: 'order-1',
      items: distinct.map(s => ({ source: s.grant.source, grantSignature: s.grantSignature })),
    }
    await expect(originals(distinct, { ...purchase, payer: 'other' } as never, wallet, new AbortController().signal))
      .rejects.toThrow('Reconnect the paying wallet.')
    const mismatch = { ...purchase, items: purchase.items.map((item, i) => i === 1 ? { ...item, source: 'f'.repeat(64) } : item) }
    await expect(originals(distinct, mismatch as never, wallet, new AbortController().signal))
      .rejects.toThrow('Recording does not match the settled license.')
    await expect(originals(distinct.slice(0, 2), purchase as never, wallet, new AbortController().signal))
      .rejects.toThrow('Reconnect the paying wallet.')
    const aborted = new AbortController()
    aborted.abort(new Error('stopped'))
    await expect(originals(distinct, purchase as never, wallet, aborted.signal)).rejects.toThrow('stopped')

    const unlocked = await originals(distinct, purchase as never, wallet, new AbortController().signal)
    expect(unlocked).toHaveLength(3)
    expect(unlocked[0]!.frames).toBe(720_000)
    expect(calls.filter(c => c.url.includes('/auth/nonce'))).toHaveLength(4)
  })
})
