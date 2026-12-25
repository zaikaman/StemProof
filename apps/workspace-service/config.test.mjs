import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, X509Certificate } from 'node:crypto'
import { loadConfig } from './src/config.ts'
import { TESTNET } from '../receipt-service/src/config.ts'
import { S3Client } from '@aws-sdk/client-s3'
import { r2Storage } from './src/r2.ts'

test('R2 uploads retain Content-MD5 without a second checksum', async () => {
  const { storage, bucket } = loadConfig(validConfig())
  const client = new S3Client(storage)
  const stop = new Error('Stop before transport')
  let headers
  client.middlewareStack.add(() => async ({ request }) => {
    headers = request.headers
    throw stop
  }, { step: 'finalizeRequest', priority: 'low' })
  try {
    await assert.rejects(r2Storage(client, bucket).put('preview.wav', Buffer.from('audio')), stop)
    assert.ok(headers['content-md5'])
    assert.deepEqual(Object.keys(headers).filter(name => name.startsWith('x-amz-checksum-')), [])
  } finally {
    client.destroy()
  }
})

function validConfig() {
  return {
    WORKSPACE_ORIGIN: 'https://stemproof.vercel.app', WORKSPACE_NETWORK: TESTNET.network,
    WORKSPACE_PROFILE: TESTNET.profile, WORKSPACE_CHECKOUT: TESTNET.checkout,
    DATABASE_URL: 'postgresql://db.example.test/workspace?sslmode=verify-full',
    R2_ACCOUNT_ID: randomUUID().replaceAll('-', ''),
    R2_ACCESS_KEY_ID: randomUUID(), R2_SECRET_ACCESS_KEY: randomUUID(), R2_BUCKET: 'private-workspace',
  }
}

test('validate every prerequisite before contacting a provider', () => {
  const env = validConfig()
  assert.throws(() => loadConfig({}))
  assert.equal(loadConfig(env).origin, env.WORKSPACE_ORIGIN)
  for (const name of Object.keys(env)) assert.throws(() => loadConfig({ ...env, [name]: '' }), Error, name)
  for (const [key, value] of Object.entries({
    WORKSPACE_ORIGIN: env.WORKSPACE_ORIGIN + '/', WORKSPACE_NETWORK: 'public',
    WORKSPACE_PROFILE: randomUUID(), WORKSPACE_CHECKOUT: randomUUID(), PORT: '65536',
    DATABASE_URL: 'postgres://db.example.test/workspace', R2_ACCOUNT_ID: 'user@storage.example.test',
    R2_BUCKET: '../private', R2_JURISDICTION: 'other',
  })) assert.throws(() => loadConfig({ ...env, [key]: value }), Error, key)
})

test('root template covers the required settings and pins the reviewed testnet', async () => {
  const { readFile } = await import('node:fs/promises')
  const { parseEnv } = await import('node:util')
  const env = parseEnv(await readFile(new URL('../../.env.example', import.meta.url), 'utf8'))
  for (const [key, value] of Object.entries(validConfig())) {
    if (['WORKSPACE_NETWORK', 'WORKSPACE_PROFILE', 'WORKSPACE_CHECKOUT'].includes(key)) {
      assert.equal(env[key], value)
    } else {
      assert.equal(env[key], '', key)
      env[key] = value
    }
  }
  assert.equal(loadConfig(env).port, 8788)
})

test('scope the bundled Supabase CA to direct and pooled database hosts', () => {
  function config(host) {
    return loadConfig({ ...validConfig(), DATABASE_URL: 'postgresql://' + host + '/postgres?sslmode=verify-full' })
  }
  for (const host of ['aws-0-us-east-1.pooler.supabase.com', 'db.example.supabase.co']) {
    const { database, databaseTLS } = config(host)
    assert.equal(new URL(database).search, '')
    assert.equal(databaseTLS.rejectUnauthorized, true)
    assert.equal(new X509Certificate(databaseTLS.ca).ca, true)
  }
  for (const host of ['db.example.test', 'db.example.supabase.co.example.org', 'otherpooler.supabase.com']) {
    assert.deepEqual(config(host).databaseTLS, { rejectUnauthorized: true })
  }
})

test('allows an HTTP loopback studio origin only', () => {
  const env = validConfig()
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    assert.equal(loadConfig({ ...env, WORKSPACE_ORIGIN: origin }).origin, origin)
  }
  for (const value of ['http://studio.example.test', 'http://localhost.example.test']) {
    assert.throws(() => loadConfig({ ...env, WORKSPACE_ORIGIN: value }), Error, value)
  }
})

test('R2 uses the selected Cloudflare account and explicit bucket credentials', () => {
  const env = validConfig()
  for (const jurisdiction of ['', 'eu', 'us', 'fedramp']) {
    const { storage } = loadConfig({ ...env, R2_JURISDICTION: jurisdiction })
    const suffix = jurisdiction ? '.' + jurisdiction : ''
    assert.equal(storage.endpoint, 'https://' + env.R2_ACCOUNT_ID + suffix + '.r2.cloudflarestorage.com')
    assert.equal(storage.region, 'auto')
    assert.equal(storage.credentials.accessKeyId, env.R2_ACCESS_KEY_ID)
    assert.equal(storage.credentials.secretAccessKey, env.R2_SECRET_ACCESS_KEY)
  }
  assert.throws(() => loadConfig({ ...env, R2_BUCKET: 'invalid.bucket' }), /R2_BUCKET/)
  assert.throws(() => loadConfig({ ...env, R2_SECRET_ACCESS_KEY: '', AWS_SECRET_ACCESS_KEY: randomUUID() }), /R2_SECRET_ACCESS_KEY/)
})
