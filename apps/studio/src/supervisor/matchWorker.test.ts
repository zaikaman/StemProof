import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  encode: vi.fn(),
  revision: 'rev',
  processing: 'proc',
  checksum: 'checksum',
  similarity: vi.fn(() => 0.75),
}))

vi.mock('onnxruntime-web/ort-wasm-simd-threaded.wasm?url', () => ({ default: '/ort.wasm' }))
vi.mock('./encoder', () => ({ encoder: controls.encode }))
vi.mock('./clap', () => ({
  revision: controls.revision,
  processing: controls.processing,
  checksum: controls.checksum,
  similarity: controls.similarity,
  valid: () => true,
}))

const originalFetch = globalThis.fetch
const originalCaches = (globalThis as { caches?: unknown }).caches
afterEach(() => {
  globalThis.fetch = originalFetch
  ;(globalThis as { caches?: unknown }).caches = originalCaches
  vi.restoreAllMocks()
})

function setSelf() {
  const posted: unknown[] = []
  const self = {
    onmessage: null as null | ((event: { data: Float32Array }) => Promise<void>),
    postMessage: vi.fn((message: unknown) => posted.push(message)),
  }
  vi.stubGlobal('self', self)
  return { self, posted }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

test('match worker scores catalog vectors with cached and fetched assets and reports failures', async () => {
  const { self, posted } = setSelf()
  await import('./matchWorker')
  const handler = self.onmessage!
  const data = new Float32Array([0.1])
  const vector = Array.from({ length: 512 }, (_, i) => i === 0 ? 1 : 0)

  const cache = {
    match: vi.fn(async (url: string) => (url.includes('encoder') ? new Response(new Uint8Array([1]).buffer) : undefined)),
    put: vi.fn(async () => {}),
  }
  const cacheDelete = vi.fn(async () => true)
  vi.stubGlobal('caches', {
    open: vi.fn(async () => cache),
    delete: cacheDelete,
  })
  const assetResponses = [
    new Response(new Uint8Array([2]).buffer, { status: 200 }),
  ]
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const text = String(url)
    if (text.endsWith('/vectors')) return json(200, { revision: 'rev', processing: 'proc', rows: [{ id: 'row-1', embedding: vector }] })
    if (assetResponses.length) return assetResponses.shift()!
    return new Response('missing', { status: 404 })
  }) as unknown as typeof fetch
  controls.encode.mockResolvedValue(async () => vector)
  await handler({ data })
  expect(posted.at(-1)).toEqual({ scores: [['row-1', 0.75]] })
  expect(cache.match).toHaveBeenCalledWith('/api/v3/supervisor/encoder/checksum')
  expect(cache.put).toHaveBeenCalledOnce()

  // Fetch failure for an asset clears the cache and posts an error.
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).endsWith('/vectors')) return json(200, { revision: 'rev', processing: 'proc', rows: [{ id: 'r', embedding: vector }] })
    return new Response('missing', { status: 404 })
  }) as unknown as typeof fetch
  await handler({ data })
  expect(cacheDelete).toHaveBeenCalled()
  expect(posted.at(-1)).toEqual({ error: true })

  // Invalid catalog responses also report an error.
  for (const response of [
    new Response('no', { status: 500 }),
    json(200, { revision: 'other', processing: 'proc', rows: [] }),
    json(200, { revision: 'rev', processing: 'other', rows: [{}] }),
    json(200, { revision: 'rev', processing: 'proc', rows: [] }),
  ]) {
    globalThis.fetch = vi.fn(async () => response.clone()) as unknown as typeof fetch
    await handler({ data })
    expect(posted.at(-1)).toEqual({ error: true })
  }

  // Missing Cache API storage still fetches assets.
  vi.stubGlobal('caches', { open: vi.fn(async () => { throw Error('no cache') }), delete: vi.fn(async () => {}) })
  let assetFetches = 0
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).endsWith('/vectors')) return json(200, { revision: 'rev', processing: 'proc', rows: [{ id: 'r', embedding: vector }] })
    assetFetches++
    return new Response(new Uint8Array([3]).buffer, { status: 200 })
  }) as unknown as typeof fetch
  controls.encode.mockResolvedValue(async () => vector)
  await handler({ data })
  expect(assetFetches).toBe(2)
  expect(posted.at(-1)).toEqual({ scores: [['r', 0.75]] })
})
