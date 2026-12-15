import { createAdaptorServer } from '@hono/node-server'
import { setTimeout as pause } from 'node:timers/promises'
import { createApi } from './api.ts'
import { Store } from './store.ts'
import type { Config } from './config.ts'
import { type Adapters, workOnce } from './worker.ts'

export async function startServer(config: Config, adapters: Adapters) {
  const store = new Store(config.directory)
  const shutdown = new AbortController()
  const { signal } = shutdown
  let healthy = true
  const app = createApi(store, config.profile.profile, config.origins, {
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
        }
        const busy = await workOnce(store, config.profile, adapters, signal)
        healthy = true
        if (busy) continue
      } catch {
        healthy = false
        console.error('Collector storage unavailable')
      }
      await pause(healthy ? 500 : 5000, undefined, { signal }).catch(() => {})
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
