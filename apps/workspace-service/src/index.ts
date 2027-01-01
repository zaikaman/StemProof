import { workspace } from './workspace.ts'
import { startWebhooks } from './webhooks.ts'
import { serve } from '@hono/node-server'
import {
  S3Client,
  HeadBucketCommand,
} from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { ensureCatalogSchema, seedDefaultStems } from './catalog.ts'
import { r2Storage, verifyBucketIdentity } from './r2.ts'
import { pruneStudio } from './studioSync.ts'
import { pruneReviews } from './reviews.ts'

import { loadConfig, verifyDatabaseIdentity } from './config.ts'

const config = loadConfig()
const { origin, bucket: Bucket, port, hostname } = config
const sql = postgres(config.database, {
  connection: config.webhook ? { 'stemproof.webhook': config.webhook.destination } : {},
  ssl: config.databaseTLS,
  max: 10,
  idle_timeout: 120,
  keep_alive: 30,
  connect_timeout: 10,
})
const r2 = new S3Client(config.storage)
const receiptShutdown = new AbortController()
let app: Awaited<ReturnType<typeof workspace>> | undefined
let retention: ReturnType<typeof setInterval> | undefined

// Bind the port immediately so idempotent seeding never trips the platform boot timeout.
// /ready stays 503 until schema checks and catalog seeding complete.
const server = serve({
  fetch(request, info) {
    if (app) return app.fetch(request, info)
    const { pathname } = new URL(request.url)
    if (pathname === '/ready') {
      return Response.json({ ready: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
    }
    return new Response('Service initializing', {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' },
    })
  },
  port,
  hostname,
})

process.once('SIGTERM', () => {
  if (retention) clearInterval(retention)
  receiptShutdown.abort()
  server.close(() => void sql.end())
})

async function init() {
  await r2.send(new HeadBucketCommand({ Bucket }))
  await verifyBucketIdentity(r2, Bucket, config.identity, { initialize: config.initializeIdentity })
  await verifyDatabaseIdentity(sql, config.identity, { initialize: config.initializeIdentity })
  const storage = r2Storage(r2, Bucket, config.identity)
  await ensureCatalogSchema(sql, config.network)
  if (config.network === 'testnet') {
    await seedDefaultStems(sql, storage, config.network)
  }
  const readyApp = await workspace(sql, storage, origin, receiptShutdown.signal, {
    network: config.network,
    seed: config.network === 'testnet',
    identity: config.identity,
  })
  if (receiptShutdown.signal.aborted) return
  app = readyApp
  const verifyDb = () => verifyDatabaseIdentity(sql, config.identity)
  if (config.webhook) startWebhooks(sql, config.webhook, receiptShutdown.signal, verifyDb)
  let pruning = false
  async function prune() {
    if (pruning) return
    pruning = true
    try {
      await verifyDb()
      await pruneReviews(sql, storage)
      await pruneStudio(sql, storage)
    }
    catch { console.error('Storage cleanup failed. Retrying on the next interval.') }
    finally { pruning = false }
  }
  void prune()
  retention = setInterval(prune, 15 * 60 * 1000)
}

init().catch((error) => {
  console.error('Workspace startup failed:', error)
  receiptShutdown.abort()
  server.close(() => void sql.end({ timeout: 5 }).finally(() => process.exit(1)))
  if ('closeAllConnections' in server) server.closeAllConnections()
})
