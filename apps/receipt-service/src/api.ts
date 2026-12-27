import { compress } from 'hono/compress'
import { createApp } from './app.ts'
import { logMetrics, logRequest, type Logger } from './logging.ts'
import { MAX_BUNDLE, type Job, type State, type ReceiptStore } from './store.ts'

type Options = { now?: () => number, limit?: number, registerLimit?: number, log?: Logger, ready?: () => boolean }

function status(job: Job, now: number) {
  const { profile, txHash, state, ledger, reason, due } = job
  const waiting = state === 'pending_rpc' || state === 'waiting_archive'
  const retryAfterSeconds = waiting && due > now ? Math.ceil((due - now) / 1000) : null
  return { profile, txHash, state, ledger, retryAfterSeconds, reason }
}

function rateLimit(limit: number) {
  const clients = new Map<string, number>()
  let end = 0
  return (client: string, time: number) => {
    if (time >= end) {
      clients.clear()
      end = time + 60_000
    }
    const count = clients.get(client) ?? 0
    if (count >= limit || (!count && clients.size >= 4096)) return Math.ceil((end - time) / 1000)
    clients.set(client, count + 1)
    return 0
  }
}

export function createApi(store: ReceiptStore, profile: string, origins: string[], options: Options = {}) {
  const app = createApp<State>()
  const checkLimit = rateLimit(options.limit ?? 120)
  const checkRegisterLimit = rateLimit(options.registerLimit ?? Math.min(options.limit ?? 120, 30))
  const log = options.log ?? console.info
  const now = options.now ?? Date.now

  app.use('*', compress(), async (c, next) => {
    const started = performance.now()
    c.header('Cache-Control', 'no-store')
    c.header('Vary', 'Origin')
    await next()
    if (c.req.method === 'PUT' && !c.res.ok) logMetrics(profile, { registrationFailures: 1 }, log)
    if (c.res.status === 403) logMetrics(profile, { accessDenials: 1 }, log)
    logRequest(log, started, c.res.status, c.get('state'))
  })
  app.all('*', async c => {
    const { method } = c.req
    const origin = c.req.header('origin')
    if (origin !== undefined) {
      if (!origins.includes(origin)) return c.json({ error: 'origin' }, 403)
      c.header('Access-Control-Allow-Origin', origin)
      c.header('Access-Control-Expose-Headers', 'Retry-After')
    }
    const time = now()
    const url = new URL(c.req.url)
    if (url.pathname === '/ready' && method === 'GET') {
      if (!(await store.ready()) || options.ready?.() === false) return c.json({ ready:false }, 503)
      return c.json({ ready:true })
    }
    // Never trust a caller-provided forwarding header.
    const client = c.env?.incoming?.socket.remoteAddress ?? 'local'
    const delay = checkLimit(client, time)
    if (delay) {
      c.header('Retry-After', String(delay))
      return c.json({ error:'rate_limit' }, 429)
    }
    if (!url.pathname.startsWith('/v1/receipts/')) return c.notFound()
    const readyMatch = /^\/v1\/receipts\/([A-Za-z0-9_-]{1,64})\/ready$/.exec(url.pathname)
    if (readyMatch) {
      if (url.search || c.req.header('transfer-encoding') ||
          (c.req.header('content-length') ?? '0') !== '0') return c.json({ error:'invalid_request' }, 400)
      if (readyMatch[1] !== profile) return c.notFound()
      if (method === 'OPTIONS' && origin) {
        c.header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        c.header('Access-Control-Allow-Headers', 'Content-Type')
        return c.body(null, 204)
      }
      if (method !== 'GET') {
        c.header('Allow', 'GET, OPTIONS')
        return c.json({ error:'method' }, 405)
      }
      if (!(await store.ready()) || options.ready?.() === false) return c.json({ ready:false }, 503)
      return c.json({ ready:true })
    }
    const parts = /^\/v1\/receipts\/([A-Za-z0-9_-]{1,64})\/([0-9a-f]{64})(\/bundle)?$/.exec(url.pathname)
    if (url.search || !parts || c.req.header('transfer-encoding') ||
        (c.req.header('content-length') ?? '0') !== '0') return c.json({ error:'invalid_request' }, 400)
    const [, requested, txHash, suffix] = parts
    if (requested !== profile || !txHash) return c.notFound()
    const allow = suffix ? 'GET, OPTIONS' : 'GET, PUT, OPTIONS'
    if (method === 'OPTIONS' && origin) {
      c.header('Access-Control-Allow-Methods', allow)
      c.header('Access-Control-Allow-Headers', 'Content-Type')
      return c.body(null, 204)
    }
    if (method !== 'GET' && (method !== 'PUT' || suffix)) {
      c.header('Allow', allow)
      return c.json({ error:'method' }, 405)
    }
    if (method === 'PUT') {
      if (options.ready?.() === false) return c.json({ ready: false }, 503)
      const registerDelay = checkRegisterLimit(client, time)
      if (registerDelay) {
        c.header('Retry-After', String(registerDelay))
        return c.json({ error:'rate_limit' }, 429)
      }
      // Reject nonempty bodies without accumulating attacker-controlled bytes.
      const reader = c.req.raw.body?.getReader()
      if (reader && !(await reader.read()).done) {
        void reader.cancel().catch(() => {})
        return c.json({ error:'invalid_request' }, 400)
      }
    }
    const job = method === 'PUT' ? await store.register(profile, txHash, time) : await store.get(profile, txHash)
    if (!job) return c.notFound()
    c.set('state', job.state)
    const view = status(job, time)
    if (view.retryAfterSeconds !== null) c.header('Retry-After', String(view.retryAfterSeconds))
    if (suffix) {
      if (job.state !== 'available') return c.json(view, 409)
      const bundle = await store.bundle(profile, txHash)
      if (!bundle || Buffer.byteLength(bundle) > MAX_BUNDLE) throw new Error('Invalid stored bundle')
      return c.body(bundle, 200, { 'Content-Type':'application/json' })
    }
    if (method === 'GET' || job.state === 'available') return c.json(view, 200)
    return c.json(view, job.state === 'blocked' ? 409 : 202)
  })
  return app
}
