import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadConfig } from './src/config.ts'
import { TESTNET } from '../receipt-service/src/config.ts'

test('validate every prerequisite before contacting a provider', () => {
  const env = {
    WORKSPACE_ORIGIN: 'https://studio.example.test', WORKSPACE_NETWORK: TESTNET.network,
    WORKSPACE_PROFILE: TESTNET.profile, WORKSPACE_CHECKOUT: TESTNET.checkout,
    DATABASE_URL: 'postgresql://db.example.test/workspace?sslmode=verify-full',
    OIDC_ISSUER: 'https://id.example.test', OIDC_CLIENT_ID: randomUUID(), OIDC_CLIENT_SECRET: randomUUID(),
    SMTP_URL: 'smtps://sender:' + randomUUID() + '@mail.example.test',
    MAIL_FROM: 'sender@example.test', S3_ENDPOINT: 'https://storage.example.test',
    AWS_REGION: 'us-east-1', WORKSPACE_BUCKET: 'private-workspace',
  }
  assert.throws(() => loadConfig({}))
  assert.equal(loadConfig(env).origin, env.WORKSPACE_ORIGIN)
  for (const name of Object.keys(env)) assert.throws(() => loadConfig({ ...env, [name]: '' }), Error, name)
  for (const [key, value] of Object.entries({
    WORKSPACE_ORIGIN: env.WORKSPACE_ORIGIN + '/', WORKSPACE_NETWORK: 'public',
    WORKSPACE_PROFILE: randomUUID(), WORKSPACE_CHECKOUT: randomUUID(), PORT: '65536',
    OIDC_ISSUER: 'http://id.example.test', SMTP_URL: 'smtps://mail.example.test',
    DATABASE_URL: 'postgres://db.example.test/workspace', S3_ENDPOINT: 'https://user@storage.example.test',
    MAIL_FROM: 'invalid', WORKSPACE_BUCKET: '../private',
  })) assert.throws(() => loadConfig({ ...env, [key]: value }), Error, key)
})
