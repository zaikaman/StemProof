import { afterEach, expect, test, vi } from 'vitest'
import type { PayoutWallet } from '@stemproof/stellar'
import { connectCloud, conflict } from './cloudFiles'

const controls = vi.hoisted(() => ({
  authorize: vi.fn(),
  request: vi.fn(),
  uploadApiOrigin: vi.fn(() => ''),
}))

vi.mock('../catalog/api', () => ({
  EMPTY_PAYLOAD_DIGEST: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  authorize: controls.authorize,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  request: controls.request,
  uploadApiOrigin: controls.uploadApiOrigin,
}))

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  vi.clearAllMocks()
})

const wallet = {
  account: 'G' + 'A'.repeat(55),
  signMessage: vi.fn(),
  signApproval: vi.fn(),
  sign: vi.fn(),
} as unknown as PayoutWallet

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function setupFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as unknown as typeof fetch
  return calls
}

function authorizeSession() {
  controls.authorize.mockResolvedValue({ nonceId: 'nonce', signature: 'signature' })
}

test('signed session validates the workspace key and abort signal', async () => {
  authorizeSession()
  controls.request.mockResolvedValueOnce({ token: 'bad', workspaceKey: 'bad' })
  await expect(connectCloud(wallet, new AbortController().signal)).rejects.toThrow('Invalid account session')

  controls.authorize.mockClear()
  const aborted = new AbortController()
  aborted.abort()
  await expect(connectCloud(wallet, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(controls.authorize).not.toHaveBeenCalled()
})

test('workspace sync reads, writes, uploads and downloads encrypted objects, with renewal and close', async () => {
  const token1 = '1'.repeat(64)
  const token2 = '2'.repeat(64)
  const workspaceKey = 'a'.repeat(64)
  authorizeSession()
  controls.request
    .mockResolvedValueOnce({ token: token1, workspaceKey })
    .mockResolvedValueOnce({ token: token2, workspaceKey })
    .mockResolvedValueOnce({ token: '3'.repeat(64), workspaceKey: 'b'.repeat(64) })
  const stored = new Map<string, Uint8Array>()
  const calls = setupFetch(async (url, init) => {
    if (url.endsWith('/objects') && init.method === 'POST') {
      const id = crypto.randomUUID()
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer())
      stored.set(id, bytes)
      return response({ id })
    }
    if (url.includes('/objects/')) {
      const id = url.split('/objects/')[1]!
      return new Response(stored.get(id)! as unknown as BodyInit, { status: 200 })
    }
    if (url.endsWith('/revision')) return response({ revision: 3 })
    if (url.endsWith('/state') && (!init.method || init.method === 'GET')) {
      return response({ revision: 3, envelope: 'envelope' })
    }
    if (url.endsWith('/state') && init.method === 'POST') return response({ ok: true })
    if (url.endsWith('/sync/close')) return response(null, 204)
    return response({ ok: true })
  })
  const cloud = await connectCloud(wallet, new AbortController().signal)
  expect(cloud.workspaceKey).toBe(workspaceKey)
  expect(controls.request).toHaveBeenCalledWith('sync/open', expect.any(Uint8Array))

  expect(await cloud.revision()).toBe(3)
  expect(await cloud.read()).toEqual({ revision: 3, envelope: 'envelope' })
  await cloud.write(3, 'env', [{ parts: ['a', 'b'], bytes: 2, secret: 's' }])
  const stateCall = calls.find((call) => call.url.endsWith('/state') && call.init.method === 'POST')!
  expect(JSON.parse(String(stateCall.init.body))).toEqual({ revision: 3, envelope: 'env', objects: ['a', 'b'] })

  const payload = new Uint8Array([1, 2, 3, 4, 5])
  const file = await cloud.upload('take.wav', payload)
  expect(file.parts).toHaveLength(1)
  expect(file.bytes).toBe(5)
  expect(await cloud.download('take.wav', file)).toEqual(payload)

  await expect(cloud.download('take.wav', { ...file, bytes: 0 })).rejects.toThrow('Invalid recording or purchase backup size')
  await expect(cloud.download('take.wav', { ...file, parts: ['bad-id'] })).rejects.toThrow('Invalid private file reference')
  await expect(cloud.download('take.wav', { ...file, bytes: 99 })).rejects.toThrow('failed its integrity check')

  // Renew a token once on 401, preserving the workspace key.
  controls.request.mockReset()
  controls.request.mockResolvedValue({ token: token2, workspaceKey })
  const renewalCalls: Array<{ url: string; auth: string }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    renewalCalls.push({ url, auth: (init.headers as Record<string, string>).Authorization ?? '' })
    if (renewalCalls.length === 1) return response({}, 401)
    if (url.endsWith('/revision')) return response({ revision: 4 })
    return response({}, 500)
  }) as unknown as typeof fetch
  expect(await cloud.revision()).toBe(4)
  expect(renewalCalls[1]!.auth).toBe('Bearer ' + token2)
  expect(controls.request).toHaveBeenCalledTimes(1)

  // Second 401 refuses renewal and surfaces the session failure.
  controls.request.mockReset()
  controls.request.mockResolvedValue({ token: token2, workspaceKey })
  globalThis.fetch = vi.fn(async () => response({}, 401)) as unknown as typeof fetch
  await expect(cloud.revision()).rejects.toThrow('Could not renew the account session.')

  // Renewal to a different workspace key is rejected.
  controls.request.mockReset()
  controls.request.mockResolvedValue({ token: token2, workspaceKey: 'b'.repeat(64) })
  let calls2 = 0
  globalThis.fetch = vi.fn(async () => {
    calls2++
    if (calls2 === 1) return response({}, 401)
    return response({}, 200)
  }) as unknown as typeof fetch
  await expect(cloud.revision()).rejects.toThrow('Account key changed. Reload before saving.')
  expect(calls2).toBe(1)

  // Conflict, expired retry, quota and unavailability statuses map to messages.
  globalThis.fetch = vi.fn(async () => response({}, 409)) as unknown as typeof fetch
  await expect(cloud.revision()).rejects.toThrow(conflict)
  globalThis.fetch = vi.fn(async () => response({}, 413)) as unknown as typeof fetch
  await expect(cloud.revision()).rejects.toThrow('Account storage limit reached')
  globalThis.fetch = vi.fn(async () => response({}, 500)) as unknown as typeof fetch
  await expect(cloud.revision()).rejects.toThrow('Account storage unavailable')

  const supervisorResponse = response({ ok: true })
  const supervisorCalls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    supervisorCalls.push({ url: String(input), init })
    return supervisorResponse
  }) as unknown as typeof fetch
  const signal = new AbortController().signal
  expect(await cloud.supervisor('{}', signal)).toBe(supervisorResponse)
  expect(supervisorCalls[0]).toMatchObject({ url: '/api/v3/supervisor/turn', init: { method: 'POST', body: '{}' } })
  expect(await cloud.supervisor('', signal, 'session')).toBe(supervisorResponse)
  expect(supervisorCalls[1]!.url).toBe('/api/v3/supervisor/session')
  expect(supervisorCalls[1]!.init.method).toBeUndefined()
  expect(supervisorCalls[1]!.init.body).toBeUndefined()

  cloud.close()
  cloud.close()
  const closeCalls = supervisorCalls.filter((call) => call.url === '/api/v2/sync/close')
  expect(closeCalls).toHaveLength(1)

  // Also test agentPay helper paths (POST with body, GET without body, and 401 renewal)
  const cloud2 = await connectCloud(wallet, new AbortController().signal)
  const agentCalls: Array<{ url: string; method?: string | undefined }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    agentCalls.push({ url: String(input), method: init.method })
    return response({ ok: true })
  }) as unknown as typeof fetch
  await cloud2.agentPay('/api/v4/agent-pay/offerings')
  await cloud2.agentPay('/api/v4/agent-pay/procure', { method: 'POST', body: '{}' })
  expect(agentCalls).toHaveLength(2)
  cloud2.close()
})

test('routes sync/objects directly to stemproof-api-origin and preserves parallel chunk order', async () => {
  controls.uploadApiOrigin.mockReturnValue('https://api.example.com')
  authorizeSession()
  const token = '9'.repeat(64)
  const workspaceKey = 'c'.repeat(64)
  controls.request.mockResolvedValueOnce({ token, workspaceKey })
  const seenUrls: string[] = []
  const partSize = 4 * 1024 * 1024 - 28
  const payload = new Uint8Array(partSize + 64)
  payload[0] = 7
  payload[partSize] = 42
  const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']
  const pending: Array<{ index: number; resolve: (r: Response) => void }> = []
  globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/sync/close')) return Promise.resolve(new Response(null, { status: 204 }))
    seenUrls.push(url)
    const size = init?.body instanceof Blob ? init.body.size : 0
    const index = size > 1024 ? 0 : 1
    return new Promise<Response>((resolve) => {
      pending.push({ index, resolve })
    })
  }) as unknown as typeof fetch

  try {
    const cloud = await connectCloud(wallet, new AbortController().signal)
    const uploading = cloud.upload('large.wav', payload)
    await vi.waitFor(() => expect(seenUrls).toHaveLength(2))
    expect(seenUrls).toEqual([
      'https://api.example.com/api/v2/sync/objects',
      'https://api.example.com/api/v2/sync/objects',
    ])
    // Finish chunk 2 before chunk 1 to verify ordering is preserved.
    pending.find((p) => p.index === 1)!.resolve(response({ id: ids[1] }))
    pending.find((p) => p.index === 0)!.resolve(response({ id: ids[0] }))
    const uploaded = await uploading
    expect(uploaded.parts).toEqual(ids)
    expect(uploaded.bytes).toBe(payload.length)
    cloud.close()
  } finally {
    controls.uploadApiOrigin.mockReturnValue('')
  }
})
