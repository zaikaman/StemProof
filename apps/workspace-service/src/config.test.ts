import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { randomUUID, X509Certificate } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { TESTNET } from '../../receipt-service/src/config.ts'
import { capabilities, loadConfig, supervisorConfig, type EnvironmentIdentity } from './config.ts'
import { BUCKET_IDENTITY_KEY, verifyBucketIdentity } from './r2.ts'

function valid(overrides: Record<string, string> = {}) {
  return {
    WORKSPACE_ORIGIN: 'https://stemproof.vercel.app',
    WORKSPACE_NETWORK: TESTNET.network,
    WORKSPACE_PROFILE: TESTNET.profile,
    WORKSPACE_CHECKOUT: TESTNET.checkout,
    DATABASE_URL: 'postgresql://db.example.test/workspace?sslmode=verify-full',
    R2_ACCOUNT_ID: randomUUID().replaceAll('-', ''),
    R2_ACCESS_KEY_ID: randomUUID(),
    R2_SECRET_ACCESS_KEY: randomUUID(),
    R2_BUCKET: 'private-workspace',
    ...overrides,
  }
}

describe('workspace service configuration', () => {
  test('exposes frozen capabilities from the reviewed testnet', () => {
    expect(capabilities).toEqual({
      network: TESTNET.network,
      profile: TESTNET.profile,
      checkout: TESTNET.checkout,
      catalogReady: true,
    })
    expect(Object.isFrozen(capabilities)).toBe(true)
  })

  test('loads a valid configuration and defaults optional values', () => {
    const env = valid()
    const config = loadConfig(env)
    expect(config.origin).toBe(env.WORKSPACE_ORIGIN)
    expect(config.port).toBe(8788)
    expect(config.hostname).toBe('127.0.0.1')
    expect(config.bucket).toBe('private-workspace')
    expect(config.webhook).toBeUndefined()
    expect(config.databaseTLS).toEqual({ rejectUnauthorized: true })
    expect(config.database).toBe('postgresql://db.example.test/workspace')
    expect(config.storage.endpoint).toBe(
      'https://' + env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    )
    expect(config.storage.region).toBe('auto')
    expect(config.storage.forcePathStyle).toBe(true)
    expect(config.storage.requestChecksumCalculation).toBe('WHEN_REQUIRED')
    expect(config.storage.credentials).toEqual({
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    })
  })

  test('rejects every missing or malformed setting', () => {
    expect(() => loadConfig({})).toThrow()
    const env = valid()
    for (const name of Object.keys(env)) {
      expect(() => loadConfig({ ...env, [name]: '' }), name).toThrow()
      expect(() => loadConfig({ ...env, [name]: '   ' }), name).toThrow()
    }
    expect(loadConfig({ ...env, WORKSPACE_BIND: '0.0.0.0' }).hostname).toBe('0.0.0.0')
    const invalid: Array<[string, Record<string, string>]> = [
      ['network', { WORKSPACE_NETWORK: 'public' }],
      ['profile', { WORKSPACE_PROFILE: randomUUID() }],
      ['checkout', { WORKSPACE_CHECKOUT: randomUUID() }],
      ['unapproved site', { WORKSPACE_ORIGIN: 'https://studio.example.test' }],
      ['origin slash', { WORKSPACE_ORIGIN: env.WORKSPACE_ORIGIN + '/' }],
      ['origin http', { WORKSPACE_ORIGIN: 'http://studio.example.test' }],
      ['origin auth', { WORKSPACE_ORIGIN: 'https://user:pass@studio.example.test' }],
      ['origin query', { WORKSPACE_ORIGIN: 'https://studio.example.test?x=1' }],
      ['origin hash', { WORKSPACE_ORIGIN: 'https://studio.example.test#x' }],
      ['database protocol', { DATABASE_URL: 'postgres://db.example.test/workspace' }],
      ['database ssl', { DATABASE_URL: 'postgresql://db.example.test/workspace' }],
      ['database extra param', { DATABASE_URL: 'postgresql://db.example.test/workspace?sslmode=verify-full&x=1' }],
      ['database no path', { DATABASE_URL: 'postgresql://db.example.test?sslmode=verify-full' }],
      ['account', { R2_ACCOUNT_ID: 'user@storage.example.test' }],
      ['jurisdiction', { R2_JURISDICTION: 'other' }],
      ['bucket', { R2_BUCKET: '../private' }],
      ['port high', { PORT: '65536' }],
      ['port zero', { PORT: '0' }],
      ['port float', { PORT: '1.5' }],
    ]
    for (const [name, override] of invalid) {
      expect(() => loadConfig({ ...env, ...override }), name).toThrow()
    }
  })

  test('allows loopback HTTP origins, database CA and R2 jurisdictions', () => {
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']) {
      expect(loadConfig(valid({ WORKSPACE_ORIGIN: origin })).origin).toBe(origin)
    }
    for (const host of ['aws-0-us-east-1.pooler.supabase.com', 'db.example.supabase.co']) {
      const config = loadConfig(valid({ DATABASE_URL: 'postgresql://' + host + '/postgres?sslmode=verify-full' }))
      expect(new URL(config.database).search).toBe('')
      expect(config.databaseTLS.rejectUnauthorized).toBe(true)
      const ca = (config.databaseTLS as { ca?: Buffer }).ca
      expect(ca).toBeDefined()
      expect(new X509Certificate(ca!).ca).toBe(true)
    }
    for (const host of ['db.example.test', 'db.example.supabase.co.example.org', 'otherpooler.supabase.com']) {
      expect(loadConfig(valid({ DATABASE_URL: 'postgresql://' + host + '/postgres?sslmode=verify-full' })).databaseTLS)
        .toEqual({ rejectUnauthorized: true })
    }
    const account = valid().R2_ACCOUNT_ID
    for (const jurisdiction of ['', 'eu', 'us', 'fedramp']) {
      const config = loadConfig(valid({ R2_ACCOUNT_ID: account, R2_JURISDICTION: jurisdiction }))
      const suffix = jurisdiction ? '.' + jurisdiction : ''
      expect(config.storage.endpoint).toBe(
        'https://' + account + suffix + '.r2.cloudflarestorage.com',
      )
    }
  })

  test('enables webhooks only with a valid HTTPS destination and secret', () => {
    const env = valid({
      STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test/event',
      STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32),
    })
    expect(loadConfig(env).webhook).toMatchObject({
      url: 'https://hooks.example.test/event',
      secret: 's'.repeat(32),
    })
    expect(() => loadConfig(valid({ STEMPROOF_WEBHOOK_URL: 'http://hooks.example.test' }))).toThrow(/webhook/i)
    expect(() => loadConfig(valid({ STEMPROOF_WEBHOOK_SECRET: 'short' }))).toThrow(/webhook/i)
  })

  test('parses the optional supervisor gateway configuration', () => {
    const env = {
      AI_BASE_URL: 'https://ai.example.test/v1/chat/completions/',
      AI_API_KEY: randomUUID(),
      AI_MODEL: 'gpt-6-luna',
      AI_VIDEO_MODEL: 'gemini-3.5-flash-lite',
    }
    expect(supervisorConfig(env)).toEqual({
      chat: 'https://ai.example.test/v1/chat/completions',
      video: 'https://ai.example.test/v1beta/models/gemini-3.5-flash-lite:generateContent',
      videoModel: 'gemini-3.5-flash-lite',
      model: 'gpt-6-luna',
      key: env.AI_API_KEY,
    })
    expect(supervisorConfig({
      AI_BASE_URL: env.AI_BASE_URL,
      AI_API_KEY: env.AI_API_KEY,
      AI_MODEL: 'provider/custom-model:latest',
    })).toEqual({
      chat: 'https://ai.example.test/v1/chat/completions',
      model: 'provider/custom-model:latest',
      key: env.AI_API_KEY,
    })
    expect(supervisorConfig({ ...env, AI_MODEL: '  chat-model-1  ', AI_VIDEO_MODEL: '  video-model-1  ' })).toEqual({
      chat: 'https://ai.example.test/v1/chat/completions',
      video: 'https://ai.example.test/v1beta/models/video-model-1:generateContent',
      videoModel: 'video-model-1',
      model: 'chat-model-1',
      key: env.AI_API_KEY,
    })
    expect(supervisorConfig({ ...env, AI_BASE_URL: 'https://ai.example.test/v1/' })?.chat)
      .toBe('https://ai.example.test/v1/chat/completions')
    for (const AI_BASE_URL of ['http://example.test', 'https://a@host', 'https://ai.example.test?', 'https://ai.example.test#x', 'https://ai.example.test\\x', '']) {
      expect(supervisorConfig({ ...env, AI_BASE_URL }), AI_BASE_URL).toBeUndefined()
    }
    expect(supervisorConfig({ ...env, AI_API_KEY: 'bad key' })).toBeUndefined()
    expect(supervisorConfig({ ...env, AI_API_KEY: '' })).toBeUndefined()
    for (const AI_MODEL of ['', '   ', 'bad model', '../secret', 'a..b', 'a//b', 'a/', 'a?b', 'a'.repeat(129)]) {
      expect(supervisorConfig({ ...env, AI_MODEL }), AI_MODEL).toBeUndefined()
    }
    for (const AI_VIDEO_MODEL of ['bad/model', 'bad:model', '../secret', 'a..b', 'bad model', 'a'.repeat(129)]) {
      expect(supervisorConfig({ ...env, AI_VIDEO_MODEL }), AI_VIDEO_MODEL).toBeUndefined()
    }
    expect(supervisorConfig({})).toBeUndefined()
  })
})

describe('verifyBucketIdentity', () => {
  const identity: EnvironmentIdentity = {
    network: TESTNET.network,
    networkId: '0'.repeat(64),
    databaseLabel: 'workspace',
    bucketLabel: 'private-workspace',
  }

  function fakeClient(store: Map<string, string>, failGet?: unknown) {
    return {
      async send(command: unknown) {
        if (command instanceof GetObjectCommand) {
          if (failGet !== undefined) throw failGet
          const value = store.get(command.input.Key!)
          if (value === undefined) {
            const err = new Error('NoSuchKey')
            err.name = 'NoSuchKey'
            throw err
          }
          return { Body: { transformToString: async () => value } }
        }
        if (command instanceof PutObjectCommand) {
          store.set(command.input.Key!, Buffer.from(command.input.Body as Uint8Array).toString('utf8'))
          return {}
        }
        throw Error('Unexpected command')
      },
    } as unknown as S3Client
  }

  test('rejects mismatched bucket names, missing markers, oversized markers, and non-404 errors', async () => {
    const store = new Map<string, string>()
    await expect(verifyBucketIdentity(fakeClient(store), 'wrong-bucket', identity)).rejects.toThrow(/mismatch/i)
    await expect(verifyBucketIdentity(fakeClient(store), identity.bucketLabel, identity)).rejects.toThrow(/missing/i)
    await expect(
      verifyBucketIdentity(fakeClient(store, Object.assign(new Error('Forbidden'), { $metadata: { httpStatusCode: 403 } })), identity.bucketLabel, identity),
    ).rejects.toThrow('Forbidden')
    store.set(BUCKET_IDENTITY_KEY, 'x'.repeat(4097))
    await expect(verifyBucketIdentity(fakeClient(store), identity.bucketLabel, identity)).rejects.toThrow(/Oversized/)
  })

  test('initializes missing marker when requested and verifies existing marker', async () => {
    const store = new Map<string, string>()
    const client = fakeClient(store)
    await expect(verifyBucketIdentity(client, identity.bucketLabel, identity, { initialize: true })).resolves.toEqual(identity)
    expect(JSON.parse(store.get(BUCKET_IDENTITY_KEY)!)).toEqual(identity)
    await expect(verifyBucketIdentity(client, identity.bucketLabel, identity)).resolves.toEqual(identity)
    await expect(
      verifyBucketIdentity(client, identity.bucketLabel, { ...identity, databaseLabel: 'other' }),
    ).rejects.toThrow(/mismatch/i)
  })
})
