import { readFile } from 'node:fs/promises'
import { serve } from '@hono/node-server'
import postgres from 'postgres'
import { signingService } from './authority.ts'
import { loadAuthority } from './trust.ts'

async function start() {
  const profile = loadAuthority()
  const { AUTHORITY_READ_DATABASE, AUTHORITY_PKCS8_FILE, AUTHORITY_PKCS8, WORKSPACE_AUTHORITY_TOKEN, DYNO } =
    process.env
  if (
    !profile ||
    profile.reviewer !== null ||
    !AUTHORITY_READ_DATABASE ||
    !WORKSPACE_AUTHORITY_TOKEN ||
    !!AUTHORITY_PKCS8_FILE === !!AUTHORITY_PKCS8 ||
    (DYNO && !AUTHORITY_PKCS8)
  )
    throw Error()
  const db = new URL(AUTHORITY_READ_DATABASE)
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    (db.search && db.search !== '?sslmode=verify-full') ||
    db.hash
  )
    throw Error()
  db.search = ''
  const bytes = AUTHORITY_PKCS8
    ? Buffer.from(AUTHORITY_PKCS8, 'base64')
    : await readFile(AUTHORITY_PKCS8_FILE!)
  delete process.env.AUTHORITY_PKCS8
  const key = await crypto.subtle
    .importKey('pkcs8', new Uint8Array(bytes), 'Ed25519', false, ['sign'])
    .finally(() => bytes.fill(0))
  const probe = crypto.getRandomValues(new Uint8Array(32))
  const publicKey = await crypto.subtle.importKey(
    'raw',
    Buffer.from(profile.publicKey, 'hex'),
    'Ed25519',
    false,
    ['verify'],
  )
  if (
    !(await crypto.subtle.verify(
      'Ed25519',
      publicKey,
      await crypto.subtle.sign('Ed25519', key, probe),
      probe,
    ))
  )
    throw Error()
  const ca = DYNO ? await readFile(new URL('../certs/prod-ca-2021.crt', import.meta.url)) : undefined
  const sql = postgres(db.href, {
    ssl: { rejectUnauthorized: true, ...(ca && { ca }) },
    max: 4,
    connect_timeout: 4,
    idle_timeout: 30,
    fetch_types: false,
    connection: { default_transaction_read_only: true, statement_timeout: 3000 },
    onnotice() {},
  })
  if (DYNO) {
    const [check] = await sql`select current_setting('transaction_read_only')='on' and
      not has_table_privilege(current_user,'public.campaigns','INSERT,UPDATE,DELETE,TRUNCATE') and
      not has_column_privilege(current_user,'public.sessions','digest','SELECT') and
      has_column_privilege(current_user,'public.trust_snapshots','packet','SELECT') as ok`
    if (!check?.ok) throw Error()
  }
  const service = signingService(sql, profile, key, WORKSPACE_AUTHORITY_TOKEN)
  const server = serve({
    fetch: service.fetch,
    hostname: DYNO ? '0.0.0.0' : '127.0.0.1',
    port: Number(process.env.PORT || 8790),
  })
  process.once('SIGTERM', () => server.close(() => void sql.end({ timeout: 3 })))
}
start().catch(() => {
  console.error('Signing unavailable. Check issuer configuration and read-only database access.')
  process.exit(1)
})
