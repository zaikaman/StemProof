// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  store: null as unknown,
  appFetch: vi.fn(),
  apiStore: null as null | Record<string, (...args: unknown[]) => unknown>,
  apiOptions: null as null | { ready?: () => boolean },
  workOnce: vi.fn(),
  createApi: vi.fn(),
  adaptorOptions: null as null | Record<string, unknown>,
  server: null as null | {
    setTimeout: ReturnType<typeof vi.fn>
    once: ReturnType<typeof vi.fn>
    off: ReturnType<typeof vi.fn>
    listen: ReturnType<typeof vi.fn>
    address: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
  },
  errorListener: null as null | ((error: Error) => void),
  listenReady: true,
  address: { port: 4567 } as unknown,
  storeCalls: [] as Array<[string, unknown[]]>,
}))

vi.mock('@hono/node-server', () => ({
  createAdaptorServer: vi.fn((options: Record<string, unknown>) => {
    mocks.adaptorOptions = options
    const server = {
      setTimeout: vi.fn(),
      once: vi.fn((event: string, listener: (error: Error) => void) => {
        if (event === 'error') mocks.errorListener = listener
        return server
      }),
      off: vi.fn(() => server),
      listen: vi.fn((_port: number, _host: string, callback: () => void) => {
        if (mocks.listenReady) callback()
        else mocks.errorListener?.(new Error('listen failed'))
      }),
      address: vi.fn(() => mocks.address),
      close: vi.fn((callback: () => void) => callback?.()),
    }
    mocks.server = server
    return server
  }),
}))
vi.mock('./api.ts', () => ({
  createApi: (store: Record<string, (...args: unknown[]) => unknown>, profile: string, origins: string[], options: { ready?: () => boolean }) => {
    mocks.apiStore = store
    mocks.apiOptions = options
    mocks.createApi(store, profile, origins, options)
    return { fetch: mocks.appFetch }
  },
}))
vi.mock('./store.ts', () => ({
  Store: class {
    queue = () => ({ depth: 0, oldest: null })
    cleanup = vi.fn((...args: unknown[]) => {
      mocks.storeCalls.push(['cleanup', args])
    })
    close = vi.fn(() => {
      mocks.storeCalls.push(['close', []])
    })
    ready = vi.fn(async () => {
      mocks.storeCalls.push(['ready', []])
      return true
    })
    get = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['get', args])
      return 'job'
    })
    bundle = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['bundle', args])
      return 'bundle'
    })
    register = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['register', args])
      return 'registered'
    })
    claim = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['claim', args])
      return 'lease'
    })
    release = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['release', args])
    })
    captured = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['captured', args])
      return true
    })
    publish = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['publish', args])
      return true
    })
    block = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['block', args])
      return true
    })
    retry = vi.fn(async (...args: unknown[]) => {
      mocks.storeCalls.push(['retry', args])
      return true
    })
    constructor(directory: string) {
      mocks.store = this
      mocks.storeCalls.push(['constructor', [directory]])
    }
  },
}))
vi.mock('./worker.ts', () => ({ workOnce: mocks.workOnce }))

import { startServer } from './server'

const config = {
  profile: { profile: 'test-profile', exnode: '/bin/exnode' },
  host: '127.0.0.1',
  port: 8787,
  directory: '/data',
  origins: ['https://studio.example.test'],
} as never

const adapters = { capture: vi.fn(), archive: vi.fn() } as never

async function resolveUntil(predicate: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.storeCalls = []
  mocks.workOnce.mockReset()
  mocks.appFetch.mockResolvedValue(new Response('ok'))
  mocks.listenReady = true
  mocks.address = { port: 4567 }
  mocks.errorListener = null
  mocks.apiStore = null
  mocks.apiOptions = null
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('receipt collector server', () => {
  it('starts, exposes store adapters, runs the worker loop, waits and closes idempotently', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.workOnce
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('storage down'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
    const server = await startServer(config, adapters)
    expect(server.port).toBe(4567)
    expect(mocks.adaptorOptions).toEqual({
      fetch: mocks.appFetch,
      serverOptions: { headersTimeout: 5000, requestTimeout: 10_000, maxHeaderSize: 8192 },
    })
    expect(mocks.server!.setTimeout).toHaveBeenCalledWith(15_000)
    expect(mocks.createApi).toHaveBeenCalledWith(
      expect.any(Object),
      'test-profile',
      ['https://studio.example.test'],
      expect.any(Object),
    )
    expect(mocks.storeCalls.some(([name]) => name === 'constructor')).toBe(true)
    expect(mocks.storeCalls.some(([name]) => name === 'cleanup')).toBe(true)

    // Wait for the loop to hit the failing worker call and become unhealthy.
    await resolveUntil(() => mocks.workOnce.mock.calls.length >= 2 && mocks.apiOptions?.ready?.() === false)
    expect(error).toHaveBeenCalledWith('Collector storage unavailable')

    // Exercise all API store adapter methods and notification wake.
    const api = mocks.apiStore!
    expect(await api.ready!()).toBe(true)
    expect(await api.queue!('p')).toEqual({ depth: 0, oldest: null })
    expect(await api.get!('p', 'h')).toBe('job')
    expect(await api.bundle!('p', 'h')).toBe('bundle')
    expect(await api.register!('p', 'h', 100)).toBe('registered')
    expect(await api.claim!(100)).toBe('lease')
    await api.release!({})
    expect(await api.captured!({}, {}, 100)).toBe(true)
    expect(await api.publish!({}, 'bundle', 100)).toBe(true)
    expect(await api.block!({}, 'reason', 100)).toBe(true)
    expect(await api.retry!({}, 'reason', 100, 2)).toBe(true)
    expect(mocks.storeCalls.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'ready',
        'get',
        'bundle',
        'register',
        'claim',
        'release',
        'captured',
        'publish',
        'block',
        'retry',
      ]),
    )
    // Register wakes the waiting loop; the next worker result becomes healthy.
    await resolveUntil(() => mocks.workOnce.mock.calls.length >= 3 && mocks.apiOptions?.ready?.() === true)
    await resolveUntil(() => mocks.workOnce.mock.calls.length >= 4)
    expect(mocks.apiOptions?.ready?.()).toBe(true)

    const first = server.close()
    expect(server.close()).toBe(first)
    await first
    expect(mocks.server!.close).toHaveBeenCalled()
    expect(mocks.storeCalls.some(([name]) => name === 'close')).toBe(true)
    expect(mocks.apiOptions?.ready?.()).toBe(false)
    error.mockRestore()
  })

  it('closes and rethrows when listen fails', async () => {
    mocks.listenReady = false
    mocks.workOnce.mockResolvedValue(false)
    await expect(startServer(config, adapters)).rejects.toThrow('listen failed')
    expect(mocks.storeCalls.some(([name]) => name === 'close')).toBe(true)
  })

  it('rejects a missing TCP address', async () => {
    mocks.address = null
    mocks.workOnce.mockResolvedValue(false)
    await expect(startServer(config, adapters)).rejects.toThrow('Missing TCP address')
  })
})
