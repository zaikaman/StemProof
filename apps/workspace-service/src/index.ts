import { serve } from '@hono/node-server'
import {
  S3Client,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { discovery } from 'openid-client'
import { createTransport } from 'nodemailer'
import { migrate, service, prune, type Storage } from './service.ts'

import { loadConfig } from './config.ts'
import { loadAuthority } from './trust.ts'

const config = loadConfig()
const { origin, sender, bucket: Bucket, endpoint, region, port, hostname } = config
const sql = postgres(config.database, { ssl: { rejectUnauthorized: true } })
const mail = createTransport(config.smtp)
const s3 = new S3Client({ endpoint, region, forcePathStyle: true })
const [provider] = await Promise.all([
  discovery(config.issuer, config.clientId, config.clientSecret),
  mail.verify(),
  s3.send(new HeadBucketCommand({ Bucket })),
])
const storage: Storage = {
  async get(Key) {
    const data = await s3.send(new GetObjectCommand({ Key, Bucket }))
    if (!data.Body || !data.ContentLength || data.ContentLength > 42 * 1024 * 1024)
      throw Error('Invalid file')
    return data.Body.transformToByteArray()
  },
  async put(Key, Body) {
    await s3.send(new PutObjectCommand({ Key, Body, Bucket, ContentType: 'application/octet-stream' }))
  },
  async remove(Key) {
    await s3.send(new DeleteObjectCommand({ Key, Bucket }))
  },
}
await migrate(sql)
let authority
try {
  authority = loadAuthority()
} catch {
  console.error('Managed trust disabled. Check authority configuration.')
}
const app = service(
  sql,
  origin,
  async () => provider,
  storage,
  async (to, text) => {
    await mail.sendMail({ from: sender, to, text, subject: 'StemProof workspace' })
  },
  authority,
)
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
