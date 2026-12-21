import { workspace } from './workspace.ts'
import { startWebhooks } from './webhooks.ts'
import { serve } from '@hono/node-server'
import {
  S3Client,
  HeadBucketCommand,
} from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { seedDefaultStems } from './catalog.ts'
import { r2Storage } from './r2.ts'
import { pruneStudio } from './studioSync.ts'
import { pruneReviews } from './reviews.ts'


import { loadConfig } from './config.ts'

const config = loadConfig()
const { origin, bucket: Bucket, port, hostname } = config
const sql = postgres(config.database, {
  connection: config.webhook ? { 'stemproof.webhook': config.webhook.destination } : {},
  ssl: config.databaseTLS,
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
})
const r2 = new S3Client(config.storage)
await r2.send(new HeadBucketCommand({ Bucket }))
const storage = r2Storage(r2, Bucket)
await seedDefaultStems(sql, storage)
const receiptShutdown = new AbortController()
const app = await workspace(sql, storage, origin, receiptShutdown.signal)
if (config.webhook) startWebhooks(sql, config.webhook, receiptShutdown.signal)
let pruning = false
async function prune() {
  if (pruning) return
  pruning = true
  try { await pruneReviews(sql, storage); await pruneStudio(sql, storage) }
  catch { console.error('Storage cleanup failed. Retrying on the next interval.') }
  finally { pruning = false }
}
void prune()
const retention = setInterval(prune, 15 * 60 * 1000)
const server = serve({ fetch: app.fetch, port, hostname })
process.once('SIGTERM', () => {
  clearInterval(retention)
  receiptShutdown.abort()
  server.close(() => void sql.end())
})
