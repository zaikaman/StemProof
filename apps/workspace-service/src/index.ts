import { serve } from '@hono/node-server'
import {
  S3Client,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { migrate, service, prune, type Storage } from './service.ts'

import { loadConfig } from './config.ts'
import { loadAuthority } from './trust.ts'

const config = loadConfig()
const { origin, bucket: Bucket, port, hostname } = config
const sql = postgres(config.database, { ssl: config.databaseTLS })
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
    await r2.send(new PutObjectCommand({ Key, Body, Bucket, ContentType: 'application/octet-stream' }))
  },
  async remove(Key) {
    await r2.send(new DeleteObjectCommand({ Key, Bucket }))
  },
}
await migrate(sql)
let authority
try {
  authority = loadAuthority()
} catch {
  console.error('Managed trust disabled. Check authority configuration.')
}
const app = service(sql, origin, storage, authority)
const timer = setInterval(
  () => void prune(sql, storage).catch(() => console.error('Retention cleanup failed')),
  60000,
)
const server = serve({
  fetch: app.fetch,
  port,
  hostname,
})
process.once('SIGTERM', () => {
  clearInterval(timer)
  server.close(() => void sql.end())
})
