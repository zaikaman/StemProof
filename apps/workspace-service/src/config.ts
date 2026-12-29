import { readFileSync } from 'node:fs'
import type postgres from 'postgres'
import { webhookConfig } from './webhooks.ts'
import { assertStudioOrigin, NETWORKS, type Network } from '../../../packages/stellar/src/identity.ts'
import { TESTNET } from '../../receipt-service/src/config.ts'

export interface EnvironmentIdentity {
  readonly network: Network
  readonly networkId: string
  readonly databaseLabel: string
  readonly bucketLabel: string
}

export interface IdentityCheckOptions {
  initialize?: boolean
}

function isPgMissingTable(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '42P01')
}

export function assertIdentityMatch(
  actual: {
    deployment_target?: string
    network?: string
    network_id?: string
    networkId?: string
    database_label?: string
    databaseLabel?: string
    bucket_label?: string
    bucketLabel?: string
  },
  expected: EnvironmentIdentity,
  source: string,
): void {
  const target = actual.deployment_target ?? actual.network
  const networkId = actual.network_id ?? actual.networkId
  const databaseLabel = actual.database_label ?? actual.databaseLabel
  const bucketLabel = actual.bucket_label ?? actual.bucketLabel
  if (
    target !== expected.network ||
    networkId !== expected.networkId ||
    databaseLabel !== expected.databaseLabel ||
    bucketLabel !== expected.bucketLabel
  ) {
    throw Error(
      `Environment identity mismatch for ${source}: expected ${expected.network}/${expected.databaseLabel}/${expected.bucketLabel}`,
    )
  }
}

/**
 * Verifies the database's immutable environment_identity row before executing
 * migrations, seeds, pruning, job claims, or webhook dispatches.
 */
export async function verifyDatabaseIdentity(
  sql: postgres.Sql | postgres.TransactionSql,
  expected: EnvironmentIdentity,
  options: IdentityCheckOptions = {},
): Promise<EnvironmentIdentity> {
  let rows: {
    deployment_target: string
    network_id: string
    database_label: string
    bucket_label: string
  }[]
  try {
    rows = await sql`
      select deployment_target, network_id, database_label, bucket_label
      from environment_identity
      where id = 1
    `
  } catch (error) {
    if (isPgMissingTable(error)) {
      throw Error('Missing environment_identity table; run additive migration 002_dual_network_identity.sql first')
    }
    throw error
  }
  let row = rows[0]
  if (!row) {
    if (!options.initialize) {
      throw Error(`Database environment_identity is not initialized for ${expected.network}`)
    }
    await sql`
      insert into environment_identity (id, deployment_target, network_id, database_label, bucket_label)
      values (1, ${expected.network}, ${expected.networkId}, ${expected.databaseLabel}, ${expected.bucketLabel})
      on conflict (id) do nothing
    `
    const reloaded = await sql<{
      deployment_target: string
      network_id: string
      database_label: string
      bucket_label: string
    }[]>`
      select deployment_target, network_id, database_label, bucket_label
      from environment_identity
      where id = 1
    `
    row = reloaded[0]
    if (!row) {
      throw Error(`Failed to initialize environment_identity for ${expected.network}`)
    }
  }
  assertIdentityMatch(row, expected, 'database')
  return expected
}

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
  const databaseLabel = `${database.hostname}${database.pathname}`
  const network: Network = TESTNET.network
  const networkId = NETWORKS[network].networkId
  const identity: EnvironmentIdentity = Object.freeze({
    network,
    networkId,
    databaseLabel,
    bucketLabel: bucket,
  })
  const port = Number(env.PORT ?? 8788)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port')
  return {
    network,
    networkId,
    identity,
    initializeIdentity: env.STEMPROOF_INIT_IDENTITY === '1',
    webhook: webhookConfig(env),
    origin, database: database.href, databaseTLS, bucket, port,
    storage,
    hostname: env.WORKSPACE_BIND ?? '127.0.0.1',
  }
}

const CHAT_MODEL_ID = /^(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9](?:[A-Za-z0-9._:/-]{0,126}[A-Za-z0-9])?$/
const VIDEO_MODEL_ID = /^(?!.*\.\.)[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/

export type SupervisorConfig = {
  chat: string
  video?: string
  videoModel?: string
  model: string
  key: string
}

export function supervisorConfig(env: NodeJS.ProcessEnv = process.env): SupervisorConfig | undefined {
  const raw = env.AI_BASE_URL?.trim() ?? ''
  const url = URL.parse(raw)
  const key = env.AI_API_KEY?.trim()
  const model = env.AI_MODEL?.trim() ?? ''
  const videoModel = env.AI_VIDEO_MODEL?.trim() ?? ''
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    /[?#\\]/.test(raw) ||
    !key ||
    /\s/.test(key) ||
    !CHAT_MODEL_ID.test(model) ||
    (videoModel !== '' && !VIDEO_MODEL_ID.test(videoModel))
  )
    return
  const base = url.pathname.replace(/\/+$/, '').replace(/(\/chat\/completions)+$/, '')
  return {
    chat: url.origin + base + '/chat/completions',
    ...(videoModel && {
      video: url.origin + '/v1beta/models/' + encodeURIComponent(videoModel) + ':generateContent',
      videoModel,
    }),
    model,
    key,
  }
}
