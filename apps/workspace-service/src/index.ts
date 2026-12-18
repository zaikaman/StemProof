import { serve } from '@hono/node-server'
import {
  S3Client,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { catalog, seedDefaultStems, type Storage } from './catalog.ts'
import { pruneReviews } from './reviews.ts'
import { hostedReceipts } from './hostedReceipts.ts'

import { loadConfig } from './config.ts'

const config = loadConfig()
const { origin, bucket: Bucket, port, hostname } = config
const sql = postgres(config.database, {
  ssl: config.databaseTLS,
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
})
const r2 = new S3Client(config.storage)
await r2.send(new HeadBucketCommand({ Bucket }))
const storage: Storage = {
  async get(Key) {
    const data = await r2.send(new GetObjectCommand({ Key, Bucket }))
    if (!data.Body || !data.ContentLength || data.ContentLength > 42 * 1024 * 1024)
      throw Error('Invalid file')
    return data.Body.transformToByteArray()
  },
  async put(Key, Body) {
    await r2.send(new PutObjectCommand({ Key, Body, Bucket, ContentType: 'audio/wav', IfNoneMatch: '*' }))
  },
  async remove(Key) {
    await r2.send(new DeleteObjectCommand({ Key, Bucket }))
  },
}
await seedDefaultStems(sql, storage)
const app = catalog(sql, storage, origin)
const receiptShutdown = new AbortController()
const collector = await hostedReceipts(sql, origin, receiptShutdown.signal)
app.all('/v1/receipts/*', (c) => collector.fetch(c.req.raw))
let pruning = false
async function prune() {
  if (pruning) return
  pruning = true
  try { await pruneReviews(sql, storage) }
  catch { console.error('Review cleanup failed. Retrying on the next interval.') }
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
