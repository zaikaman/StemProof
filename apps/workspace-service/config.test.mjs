import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadConfig } from './src/config.ts'
import { TESTNET } from '../receipt-service/src/config.ts'

function validConfig() {
  return {
    WORKSPACE_ORIGIN: 'https://studio.example.test', WORKSPACE_NETWORK: TESTNET.network,
    WORKSPACE_PROFILE: TESTNET.profile, WORKSPACE_CHECKOUT: TESTNET.checkout,
    DATABASE_URL: 'postgresql://db.example.test/workspace?sslmode=verify-full',
    OIDC_ISSUER: 'https://id.example.test', OIDC_CLIENT_ID: randomUUID(), OIDC_CLIENT_SECRET: randomUUID(),
    SMTP_URL: 'smtps://sender:' + randomUUID() + '@mail.example.test',
    MAIL_FROM: 'sender@example.test', R2_ACCOUNT_ID: randomUUID().replaceAll('-', ''),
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
    OIDC_ISSUER: 'http://id.example.test', SMTP_URL: 'smtps://mail.example.test',
    DATABASE_URL: 'postgres://db.example.test/workspace', R2_ACCOUNT_ID: 'user@storage.example.test',
    MAIL_FROM: 'invalid', R2_BUCKET: '../private', R2_JURISDICTION: 'other',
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

test('allows an HTTP loopback studio origin only', () => {
  const env = validConfig()
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    assert.equal(loadConfig({ ...env, WORKSPACE_ORIGIN: origin }).origin, origin)
  }
  for (const value of ['http://studio.example.test', 'http://localhost.example.test']) {
    assert.throws(() => loadConfig({ ...env, WORKSPACE_ORIGIN: value }), Error, value)
  }
  assert.throws(() => loadConfig({ ...env, OIDC_ISSUER: 'http://localhost:5173' }), Error)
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
