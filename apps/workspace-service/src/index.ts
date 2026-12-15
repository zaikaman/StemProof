import { serve } from '@hono/node-server'
import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { discovery } from 'openid-client'
import { createTransport } from 'nodemailer'
import { migrate, service, prune, type Storage } from './service.ts'

function required(key: string) {
  const value = process.env[key]
  if (!value) throw Error('Missing ' + key)
  return value
}
const origin = required('WORKSPACE_ORIGIN')
if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
  throw Error('Use the exact HTTPS site origin.')
const sql = postgres(required('DATABASE_URL'))
const provider = await discovery(
  new URL(required('OIDC_ISSUER')),
  required('OIDC_CLIENT_ID'),
  required('OIDC_CLIENT_SECRET'),
)
const smtp = required('SMTP_URL')
if (!smtp.startsWith('smtps://')) throw Error('Configure encrypted SMTP.')
const sender = required('MAIL_FROM')
const mail = createTransport(smtp)
const Bucket = required('WORKSPACE_BUCKET')
const endpoint = required('S3_ENDPOINT')
if (!endpoint.startsWith('https://')) throw Error('Use private HTTPS storage.')
const s3 = new S3Client({ endpoint, region: required('AWS_REGION'), forcePathStyle: true })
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
const app = service(
  sql,
  origin,
  async () => provider,
  storage,
  async (to, text) => {
    await mail.sendMail({ from: sender, to, text, subject: 'StemProof workspace' })
  },
)
const timer = setInterval(
  () => void prune(sql, storage).catch(() => console.error('Retention cleanup failed')),
  60000,
)
const server = serve({
  fetch: app.fetch,
  port: Number(process.env.PORT ?? 8788),
  hostname: process.env.WORKSPACE_BIND ?? '127.0.0.1',
})
process.once('SIGTERM', () => {
  clearInterval(timer)
  server.close(() => void sql.end())
})
