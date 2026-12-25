import { readFileSync } from 'node:fs'
import { webhookConfig } from './webhooks.ts'
import { assertStudioOrigin } from '../../../packages/stellar/src/identity.ts'
import { TESTNET } from '../../receipt-service/src/config.ts'

export const capabilities = Object.freeze({
  network: TESTNET.network, profile: TESTNET.profile, checkout: TESTNET.checkout, catalogReady: true,
})

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  function required(key: string) {
    const value = env[key]
    if (!value?.trim()) throw Error('Missing ' + key)
    return value
  }
  function endpoint(key: string, loopback = false) {
    const url = URL.parse(required(key))
    const host = url?.hostname
    if (
      !url ||
      !(
        url.protocol === 'https:' ||
        (loopback && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(host!))
      ) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error('Invalid HTTPS endpoint for ' + key)
    return url
  }
  for (const [key, expected] of Object.entries({
    WORKSPACE_NETWORK: TESTNET.network, WORKSPACE_PROFILE: TESTNET.profile, WORKSPACE_CHECKOUT: TESTNET.checkout,
  })) if (required(key) !== expected) throw Error('Unexpected ' + key)

  const origin = assertStudioOrigin(endpoint('WORKSPACE_ORIGIN', true).origin)
  if (origin !== env.WORKSPACE_ORIGIN) throw Error('Use the exact HTTPS site origin.')
  const database = URL.parse(required('DATABASE_URL'))
  if (!database || !['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname ||
      database.pathname.length < 2 || database.searchParams.get('sslmode') !== 'verify-full' ||
      database.searchParams.size !== 1) throw Error('Require dedicated PostgreSQL with sslmode=verify-full')
  // Pass TLS settings in one place so the driver cannot replace the CA with a URL option.
  database.search = ''
  const supabase = database.hostname.endsWith('.pooler.supabase.com') ||
    /^db\.[a-z0-9-]+\.supabase\.co$/.test(database.hostname)
  const databaseTLS = {
    rejectUnauthorized: true,
    ...(supabase && { ca: readFileSync(new URL('../certs/prod-ca-2021.crt', import.meta.url)) }),
  }
  const account = required('R2_ACCOUNT_ID')
  if (!/^[a-f0-9]{32}$/.test(account)) throw Error('Invalid R2_ACCOUNT_ID')
  const jurisdiction = env.R2_JURISDICTION ?? ''
  if (!['', 'eu', 'us', 'fedramp'].includes(jurisdiction)) throw Error('Invalid R2_JURISDICTION')
  const bucket = required('R2_BUCKET')
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw Error('Invalid R2_BUCKET')
  const storage = {
    endpoint: 'https://' + account + (jurisdiction ? '.' + jurisdiction : '') + '.r2.cloudflarestorage.com',
    region: 'auto',
    forcePathStyle: true,
    // r2Storage supplies Content-MD5. R2 rejects a second SDK-generated checksum.
    requestChecksumCalculation: 'WHEN_REQUIRED' as const,
    credentials: {
      accessKeyId: required('R2_ACCESS_KEY_ID'),
      secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
    },
  }
  const port = Number(env.PORT ?? 8788)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port')
  return {
    webhook: webhookConfig(env),
    origin, database: database.href, databaseTLS, bucket, port,
    storage,
    hostname: env.WORKSPACE_BIND ?? '127.0.0.1',
  }
}

export function supervisorConfig(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.AI_BASE_URL?.trim() ?? ''
  const url = URL.parse(raw)
  const key = env.AI_API_KEY?.trim()
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
    /[?#\\]/.test(raw) || !key || /\s/.test(key) || env.AI_MODEL !== 'gpt-6-luna') return
  const base = url.pathname.replace(/\/+$/, '').replace(/(\/chat\/completions)+$/, '')
  return {
    chat: url.origin + base + '/chat/completions',
    video: url.origin + '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    model: env.AI_MODEL, key,
  }
}
