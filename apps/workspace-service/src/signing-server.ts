import { readFile } from 'node:fs/promises'
import { serve } from '@hono/node-server'
import postgres from 'postgres'
import { signingService } from './authority.ts'
import { loadAuthority } from './trust.ts'

const profile = loadAuthority()
const { AUTHORITY_READ_DATABASE, AUTHORITY_PKCS8_FILE, WORKSPACE_AUTHORITY_TOKEN } = process.env
if (
  !profile ||
  profile.reviewer !== null ||
  !AUTHORITY_READ_DATABASE ||
  !AUTHORITY_PKCS8_FILE ||
  !WORKSPACE_AUTHORITY_TOKEN
)
  throw Error('Missing isolated authority configuration')
const bytes = await readFile(AUTHORITY_PKCS8_FILE)
const key = await crypto.subtle.importKey('pkcs8', new Uint8Array(bytes), 'Ed25519', false, ['sign'])
bytes.fill(0)
const probe = crypto.getRandomValues(new Uint8Array(32))
const publicKey = await crypto.subtle.importKey(
  'raw',
  new Uint8Array(Buffer.from(profile.publicKey, 'hex')),
  'Ed25519',
  false,
  ['verify'],
)
if (
  !(await crypto.subtle.verify('Ed25519', publicKey, await crypto.subtle.sign('Ed25519', key, probe), probe))
)
  throw Error('The authority key does not match the configured issuer')
const sql = postgres(AUTHORITY_READ_DATABASE, {
  ssl: { rejectUnauthorized: true },
  max: 4,
  connection: { default_transaction_read_only: true },
})
const service = signingService(sql, profile, key, WORKSPACE_AUTHORITY_TOKEN)
serve({ fetch: service.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT || 8790) })
