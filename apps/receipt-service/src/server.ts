import { createAdaptorServer } from '@hono/node-server'
import { createApi } from './api.ts'
import { Store, type ReceiptStore } from './store.ts'
import type { Config } from './config.ts'
import { type Adapters, workOnce } from './worker.ts'
import { logMetrics, queueMetrics } from './logging.ts'

export async function startServer(config: Config, adapters: Adapters) {
  const store = new Store(config.directory)
  const shutdown = new AbortController()
  const { signal } = shutdown
  let healthy = true
  let wakeWaiter: (() => void) | null = null
  const wake = () => {
    const fn = wakeWaiter
    if (fn) {
      wakeWaiter = null
      fn()
    }
  }
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve()
        return
      }
      const onAbort = () => {
        clearTimeout(id)
        wakeWaiter = null
        resolve()
      }
      const id = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        wakeWaiter = null
        resolve()
      }, ms)
      wakeWaiter = () => {
        clearTimeout(id)
        signal.removeEventListener('abort', onAbort)
        resolve()
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  const apiStore: ReceiptStore = {
    close: () => store.close(),
    ready: () => store.ready(),
    cleanup: (now) => store.cleanup(now),
    queue: profile => store.queue(profile),
    get: (profile, txHash) => store.get(profile, txHash),
    bundle: (profile, txHash) => store.bundle(profile, txHash),
    register: (profile, txHash, now) => {
      const job = store.register(profile, txHash, now)
      wake()
      return job
    },
    claim: (now) => store.claim(now),
    release: (job) => store.release(job),
    captured: (job, record, now) => store.captured(job, record, now),
    publish: (job, bundle, now) => store.publish(job, bundle, now),
    block: (job, reason, now) => store.block(job, reason, now),
    retry: (job, reason, now, hint) => store.retry(job, reason, now, hint),
  }
  const app = createApi(apiStore, config.profile.profile, config.origins, {
    ready: () => healthy && !signal.aborted,
  })
  const server = createAdaptorServer({
    fetch: app.fetch,
    serverOptions: { headersTimeout: 5000, requestTimeout: 10_000, maxHeaderSize: 8192 },
  })
  server.setTimeout(15_000)
  try {
    store.cleanup(Date.now())
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, config.host, () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (error) {
    store.close()
    throw error
  }

  async function loop() {
    let nextCleanup = 0
    while (!signal.aborted) {
      try {
        const now = Date.now()
        if (now >= nextCleanup) {
          store.cleanup(now)
          nextCleanup = now + 30_000
          const { depth, oldest } = store.queue(config.profile.profile)
          logMetrics(config.profile.profile, queueMetrics(depth, oldest, now))
        }
        const busy = await workOnce(store, config.profile, adapters, signal)
        healthy = true
        if (busy) continue
      } catch {
        healthy = false
        console.error('Collector storage unavailable')
      }
      await wait(healthy ? 500 : 5000)
    }
  }
  const worker = loop()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing TCP address')
  let closing: Promise<void> | undefined
  return {
    port: address.port,
    close() {
      if (!closing) {
        shutdown.abort()
        const stopped = new Promise<void>(resolve => server.close(() => resolve()))
        closing = Promise.all([worker, stopped]).then(() => store.close())
      }
      return closing
    },
  }
}
