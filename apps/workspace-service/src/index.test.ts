// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  config: {
    network: 'testnet' as const,
    networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
    identity: {
      network: 'testnet' as const,
      networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
      databaseLabel: 'localhost/test',
      bucketLabel: 'bucket',
    },
    initializeIdentity: false,
    origin: 'https://studio.example.test',
    bucket: 'bucket',
    port: 4321,
    hostname: '127.0.0.1',
    database: 'postgres://localhost/test',
    webhook: null as null | { destination: string; secret: string },
    databaseTLS: false,
    storage: { region: 'test' },
  },
  sql: {
    end: vi.fn(async () => {}),
  },
  r2Send: vi.fn(async () => ({})),
  serveOptions: null as null | {
    fetch: (request: Request, info: unknown) => Promise<Response> | Response
    port: number
    hostname: string
  },
  close: vi.fn((callback?: () => void) => {
    callback?.()
  }),
  closeAllConnections: vi.fn(),
  readyFetch: vi.fn(async (request: Request) => new Response('ready:' + new URL(request.url).pathname)),
  workspace: vi.fn(),
  ensureCatalogSchema: vi.fn(async () => {}),
  seedDefaultStems: vi.fn(async () => {}),
  r2Storage: vi.fn(() => ({ storage: true })),
  verifyBucketIdentity: vi.fn(async () => {}),
  verifyDatabaseIdentity: vi.fn(async () => {}),
  startWebhooks: vi.fn(),
  pruneReviews: vi.fn(async () => {}),
  pruneStudio: vi.fn(async () => {}),
  loadConfig: vi.fn(),
  intervalCallback: null as null | (() => void),
}))

vi.mock('./config.ts', () => ({ loadConfig: mocks.loadConfig, verifyDatabaseIdentity: mocks.verifyDatabaseIdentity }))
vi.mock('postgres', () => ({ default: vi.fn(() => mocks.sql) }))
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = mocks.r2Send
  },
  HeadBucketCommand: class {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  },
}))
vi.mock('@hono/node-server', () => ({
  serve: vi.fn((options: typeof mocks.serveOptions) => {
    mocks.serveOptions = options
    return {
      close: mocks.close,
      closeAllConnections: mocks.closeAllConnections,
    }
  }),
}))
vi.mock('./workspace.ts', () => ({ workspace: mocks.workspace }))
vi.mock('./webhooks.ts', () => ({ startWebhooks: mocks.startWebhooks }))
vi.mock('./catalog.ts', () => ({ ensureCatalogSchema: mocks.ensureCatalogSchema, seedDefaultStems: mocks.seedDefaultStems }))
vi.mock('./r2.ts', () => ({ r2Storage: mocks.r2Storage, verifyBucketIdentity: mocks.verifyBucketIdentity }))
vi.mock('./studioSync.ts', () => ({ pruneStudio: mocks.pruneStudio }))
vi.mock('./reviews.ts', () => ({ pruneReviews: mocks.pruneReviews }))

async function loadModule() {
  await import('./index')
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mocks.config.webhook = null
  mocks.close.mockImplementation((callback?: () => void) => {
    callback?.()
  })
  mocks.sql.end.mockResolvedValue(undefined)
  mocks.r2Send.mockResolvedValue({})
  mocks.loadConfig.mockReturnValue(mocks.config)
  mocks.ensureCatalogSchema.mockResolvedValue(undefined)
  mocks.seedDefaultStems.mockResolvedValue(undefined)
  mocks.verifyBucketIdentity.mockResolvedValue(undefined)
  mocks.verifyDatabaseIdentity.mockResolvedValue(undefined)
  mocks.workspace.mockResolvedValue({ fetch: mocks.readyFetch })
  mocks.pruneReviews.mockResolvedValue(undefined)
  mocks.pruneStudio.mockResolvedValue(undefined)
  mocks.intervalCallback = null
  vi.spyOn(globalThis, 'setInterval').mockImplementation((callback) => {
    mocks.intervalCallback = callback as () => void
    return 1 as unknown as ReturnType<typeof setInterval>
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('workspace service entry', () => {
  it('serves initializing responses, initializes storage, wires webhooks and prunes with locking', async () => {
    const listeners = new Map<string, () => void>()
    const once = vi.spyOn(process, 'once').mockImplementation(((event: string, listener: () => void) => {
      listeners.set(event, listener)
      return process
    }) as never)
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {})
    let resolvePrune!: () => void
    mocks.pruneReviews.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolvePrune = resolve
        }),
    )
    await loadModule()
    expect(mocks.serveOptions).toBeTruthy()
    expect(mocks.verifyBucketIdentity).toHaveBeenCalledWith(
      expect.any(Object),
      'bucket',
      mocks.config.identity,
      { initialize: false },
    )
    expect(mocks.verifyDatabaseIdentity).toHaveBeenCalledWith(
      mocks.sql,
      mocks.config.identity,
      { initialize: false },
    )
    expect(mocks.ensureCatalogSchema).toHaveBeenCalledWith(mocks.sql, 'testnet')
    expect(mocks.workspace).toHaveBeenCalledWith(
      mocks.sql,
      { storage: true },
      mocks.config.origin,
      expect.any(AbortSignal),
      { network: 'testnet', seed: true, identity: mocks.config.identity },
    )
    expect(mocks.seedDefaultStems).toHaveBeenCalledWith(mocks.sql, { storage: true }, 'testnet')
    expect(mocks.r2Send).toHaveBeenCalled()
    expect(mocks.r2Storage).toHaveBeenCalledWith(expect.any(Object), 'bucket', mocks.config.identity)
    expect(mocks.startWebhooks).not.toHaveBeenCalled()
    expect(mocks.intervalCallback).toBeTypeOf('function')

    // Before app assignment, but after init completes, ready app handles requests.
    const before = mocks.serveOptions!
    expect((await before.fetch(new Request('https://example.test/state'), {})).status).toBe(200)

    // Prune is running; interval callback is ignored until it finishes, then retries and logs errors.
    mocks.intervalCallback!()
    resolvePrune()
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.pruneReviews).toHaveBeenCalledTimes(1)
    expect(mocks.pruneStudio).toHaveBeenCalledTimes(1)
    mocks.pruneReviews.mockRejectedValueOnce(new Error('cleanup'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.intervalCallback!()
    await Promise.resolve()
    await Promise.resolve()
    expect(error).toHaveBeenCalledWith('Storage cleanup failed. Retrying on the next interval.')
    mocks.intervalCallback!()
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.pruneReviews).toHaveBeenCalled()
    error.mockRestore()

    // SIGTERM clears timer, aborts receipts and closes the server then sql.
    expect(listeners.has('SIGTERM')).toBe(true)
    listeners.get('SIGTERM')!()
    expect(clearIntervalSpy).toHaveBeenCalledWith(1)
    expect(mocks.close).toHaveBeenCalled()
    expect(mocks.sql.end).toHaveBeenCalled()
    once.mockRestore()
  })

  it('handles init 503 responses for ready and other paths, webhooks and export fetch app', async () => {
    mocks.config.webhook = { destination: 'https://hooks.test', secret: 'secret' }
    let resolveWorkspace!: (value: { fetch: typeof mocks.readyFetch }) => void
    mocks.workspace.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveWorkspace = resolve
        }),
    )
    await loadModule()
    const options = mocks.serveOptions!
    const ready = await options.fetch(new Request('https://example.test/ready'), {})
    expect(ready.status).toBe(503)
    expect(ready.headers.get('cache-control')).toBe('no-store')
    expect(await ready.json()).toEqual({ ready: false })
    const busy = await options.fetch(new Request('https://example.test/state'), {})
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('5')
    expect(await busy.text()).toBe('Service initializing')

    // Finish workspace init: app fetch is used and webhook loop starts.
    resolveWorkspace({ fetch: mocks.readyFetch })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.startWebhooks).toHaveBeenCalledWith(
      mocks.sql,
      mocks.config.webhook,
      expect.any(AbortSignal),
      expect.any(Function),
    )
    const handled = await options.fetch(new Request('https://example.test/after'), {})
    expect(await handled.text()).toBe('ready:/after')
  })

  it('aborts and exits when initialization fails', async () => {
    const listeners = new Map<string, () => void>()
    vi.spyOn(process, 'once').mockImplementation(((event: string, listener: () => void) => {
      listeners.set(event, listener)
      return process
    }) as never)
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 1 as unknown as ReturnType<typeof setInterval>)
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.config.webhook = null
    mocks.r2Send.mockRejectedValueOnce(new Error('boot'))
    await loadModule()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(error).toHaveBeenCalledWith('Workspace startup failed:', expect.any(Error))
    expect(mocks.close).toHaveBeenCalled()
    expect(mocks.closeAllConnections).toHaveBeenCalled()
    expect(mocks.sql.end).toHaveBeenCalledWith({ timeout: 5 })
    expect(exit).toHaveBeenCalledWith(1)
    error.mockRestore()
  })

  it('closes without closeAllConnections when the server lacks it', async () => {
    const listeners = new Map<string, () => void>()
    vi.spyOn(process, 'once').mockImplementation(((event: string, listener: () => void) => {
      listeners.set(event, listener)
      return process
    }) as never)
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 1 as unknown as ReturnType<typeof setInterval>)
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const nodeServer = await import('@hono/node-server')
    const originalServe = vi.mocked(nodeServer.serve).getMockImplementation()!
    vi.mocked(nodeServer.serve).mockImplementationOnce(((options: unknown) => {
      mocks.serveOptions = options as typeof mocks.serveOptions
      return {
        close: mocks.close,
      } as never
    }) as never)
    mocks.r2Send.mockRejectedValueOnce(new Error('boot'))
    await loadModule()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.close).toHaveBeenCalled()
    expect(exit).toHaveBeenCalledWith(1)
    vi.mocked(nodeServer.serve).mockImplementation(originalServe as never)
    error.mockRestore()
  })
})
