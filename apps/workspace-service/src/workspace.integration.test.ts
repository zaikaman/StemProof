import { ensureCatalogSchema } from './catalogSeeds.ts'
import { buffer } from 'node:stream/consumers'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { Keypair } from '@stellar/stellar-sdk'
import { test, expect, vi } from 'vitest'
import type postgres from 'postgres'
import type { S3Client } from '@aws-sdk/client-s3'
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { studioSync, pruneStudio, studioIdentity } from './studioSync.ts'
import { createNonce } from './authNonce.ts'
import {
  supervisor,
  reserve,
} from './supervisor.ts'
import { supervisorConfig } from './config.ts'
import {
  analyze,
  attachment,
  checkMedia,
  InvalidMedia,
  parseCues,
} from './media.ts'
import { r2Storage, previewLimit } from './r2.ts'
import { hostedReceipts, receiptStore } from './hostedReceipts.ts'
import { workOnce } from '../../receipt-service/src/worker.ts'
import { checkBinary } from '../../receipt-service/src/exnode.ts'

vi.mock('../../receipt-service/src/exnode.ts', () => ({ checkBinary: vi.fn(async () => {}) }))
vi.mock('../../receipt-service/src/worker.ts', () => ({ workOnce: vi.fn(async () => false) }))
vi.mock('../../receipt-service/src/capture.ts', () => ({ capture: vi.fn() }))
vi.mock('../../receipt-service/src/archive.ts', () => ({ archive: vi.fn() }))
import { refreshVectors, vectors } from './vectors.ts'
import { ARRANGEMENT, CATALOG, TESTNET } from '../../../packages/stellar/src/deployment.ts'
import { revision, processing } from '../../studio/src/supervisor/clap.ts'
import { Refused } from './planner.ts'
import { LEASE_MS } from '../../receipt-service/src/store.ts'
import type { Storage } from './catalog.ts'

type Sql = postgres.Sql

async function createDatabase() {
  const db = new PGlite()
  function serialize(strings: string[], values: unknown[], params: unknown[] = []): string {
    let text = ''
    for (let i = 0; i < strings.length; i++) {
      text += strings[i]
      if (i < values.length) {
        const value = values[i]
        if (
          value &&
          typeof value === 'object' &&
          Array.isArray((value as { strings?: unknown }).strings) &&
          Array.isArray((value as { args?: unknown }).args)
        ) {
          const nested = value as { strings: string[]; args: unknown[] }
          text += serialize(nested.strings, nested.args, params)
        } else {
          params.push(value)
          text += '$' + params.length
        }
      }
    }
    return text
  }
  function adapter(connection: Pick<PGlite, 'query' | 'exec'>) {
    const execute = async (strings: string[], values: unknown[]) => {
      const params: unknown[] = []
      const text = serialize(strings, values, params)
      const result = await connection.query(text, params)
      const rows = result.rows as unknown as Record<string, unknown> & { count?: number }
      Object.defineProperty(rows, 'count', {
        value: (result as { affectedRows?: number }).affectedRows ?? result.rows.length,
        configurable: true,
        enumerable: false,
      })
      return rows as unknown as unknown[]
    }
    const query = Object.assign(
      function queryFragment(strings: TemplateStringsArray, ...values: unknown[]) {
        const text = Array.from(strings)
        return {
          strings: text,
          args: values,
          // Match postgres.js lazy queries so nested SQL fragments only execute with their parent.
          // oxlint-disable-next-line unicorn/no-thenable
          then(onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
            return execute(text, values).then(onFulfilled, onRejected)
          },
          catch(onRejected?: (reason: unknown) => unknown) {
            return execute(text, values).catch(onRejected)
          },
          finally(onFinally?: () => void) {
            return execute(text, values).finally(onFinally)
          },
        }
      },
      {
        unsafe: (statement: string) => connection.exec(statement),
        file: (path: string) => db.exec(readFileSync(path, 'utf8')),
        begin: (fn: (tx: Sql) => Promise<unknown>) =>
          db.transaction((tx) => fn(adapter(tx) as unknown as Sql)),
      },
    )
    return query as unknown as Sql
  }
  const sql = adapter(db)
  await sql.file(fileURLToPath(new URL('./catalog-schema.sql', import.meta.url)))
  await sql.file(fileURLToPath(new URL('./marketplace-schema.sql', import.meta.url)))
  await sql.file(fileURLToPath(new URL('./migrations/002_dual_network_identity.sql', import.meta.url)))
  await sql.file(fileURLToPath(new URL('./migrations/003_checkout_intents.sql', import.meta.url)))
  const files = new Map<string, Uint8Array>()
  const storage: Storage = {
    async put(key, source) {
      files.set(key, source instanceof Uint8Array ? source : await buffer(source))
    },
    async get(key) {
      const value = files.get(key)
      if (!value) throw Error('missing ' + key)
      return value
    },
    async remove(key) {
      files.delete(key)
    },
  }
  return { db, sql, files, storage }
}

test('startup migrates disposable Postgres once and guards the deployment target', async () => {
  const { db, sql } = await createDatabase()
  try {
    await ensureCatalogSchema(sql, 'testnet')
    await ensureCatalogSchema(sql, 'testnet')
    const rows = await sql`select name from schema_migrations order by name`
    expect(rows.map(row => row.name.slice(0, 3))).toEqual(['002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015'])
    await expect(ensureCatalogSchema(sql, 'mainnet')).rejects.toThrow(/target/)
  } finally {
    await db.close()
  }
}, 20_000)

const origin = 'https://studio.example.test'
const syncScope = { origin, networkId: TESTNET.networkId, epoch: TESTNET.epoch }

test('private studio sync authenticates, stores objects, resolves revisions, expires sessions and prunes stale objects', async () => {
  const { db, sql, files, storage } = await createDatabase()
  try {
    const app = studioSync(sql, storage, syncScope)
    const challengeBody = async (pair: Keypair) => JSON.stringify(await signedChallenge(sql, pair))
    const owner = Keypair.random()
    const other = Keypair.random()
    const openPayload = await challengeBody(owner)
    const openOwner = () => app.request('/open', { method: 'POST', body: openPayload })
    const freshOpenOwner = async () =>
      app.request('/open', { method: 'POST', body: await challengeBody(owner) })
    const first = await openOwner()
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('private, no-store')
    const { token, workspaceKey } = await first.json()
    expect(workspaceKey).toMatch(/^[a-f0-9]{64}$/)
    expect((await openOwner()).status).toBe(403)
    expect((await app.request('/open', { method: 'POST', body: 'not json' })).status).toBeGreaterThanOrEqual(400)
    expect((await app.request('/open', {
      method: 'POST',
      body: JSON.stringify({ wallet: owner.publicKey(), nonceId: randomUUID(), signature: '00'.repeat(64) }),
    })).status).toBe(403)
    const auth = (path: string, data?: string) =>
      app.request(path, {
        headers: { Authorization: 'Bearer ' + token },
        ...(data !== undefined ? { method: 'POST', body: data } : {}),
      })
    expect((await app.request('/state')).status).toBe(401)
    expect((await app.request('/state', { headers: { Authorization: 'Bearer nope' } })).status).toBe(401)
    expect(await studioIdentity(sql, 'Bad')).toBeUndefined()
    expect(await studioIdentity(sql, 'Bearer ' + 'f'.repeat(64))).toBeUndefined()

    const bytes = 'encrypted recording'.repeat(3)
    expect((await auth('/objects', 'too short')).status).toBe(400)
    const uploaded = await auth('/objects', bytes)
    expect(uploaded.status).toBe(200)
    const { id } = await uploaded.json()
    expect(files.get('studio/' + id + '.stpf')).toBeInstanceOf(Uint8Array)
    expect((await auth('/objects/' + id)).status).toBe(404)
    const otherToken = await app.request('/open', { method: 'POST', body: await challengeBody(other) })
    const otherBody = await otherToken.json()
    const otherFetch = () =>
      app.request('/objects/' + id, { headers: { Authorization: 'Bearer ' + otherBody.token } })
    expect((await otherFetch()).status).toBe(404)

    const save = (rev: number, objects: string[]) =>
      JSON.stringify({ revision: rev, envelope: 'x'.repeat(80), objects })
    const otherApp = studioSync(sql, storage, syncScope)
    const otherOpened = await otherApp.request('/open', {
      method: 'POST',
      body: await challengeBody(other),
    })
    const otherAuth = (await otherOpened.json()).token
    expect((await otherApp.request('/state', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + otherAuth },
      body: save(0, [id]),
    })).status).toBe(400)
    expect((await auth('/state', save(0, [id]))).status).toBe(200)
    const fetched = await auth('/objects/' + id)
    expect(fetched.status).toBe(200)
    expect(await fetched.text()).toBe(bytes)
    expect((await otherFetch()).status).toBe(404)
    files.set('studio/' + id + '.stpf', new Uint8Array(2))
    expect((await auth('/objects/' + id)).status).toBe(503)
    files.set('studio/' + id + '.stpf', new TextEncoder().encode(bytes))
    expect((await auth('/state', save(0, []))).status).toBe(409)
    expect((await auth('/state', save(1, []))).status).toBe(200)
    expect(await (await auth('/revision')).json()).toEqual({ revision: 2 })
    expect(await (await auth('/state')).json()).toEqual({ revision: 2, envelope: 'x'.repeat(80) })
    expect((await auth('/close', '')).status).toBe(204)
    expect((await auth('/state')).status).toBe(401)

    const second = await freshOpenOwner()
    expect(second.status).toBe(200)
    expect((await second.json()).workspaceKey).toBe(workspaceKey)

    await sql`update studio_workspaces set key_id=null, revision=1 where wallet=${owner.publicKey()}`
    expect((await freshOpenOwner()).status).toBe(409)

    const freshPair = Keypair.random()
    const freshBody = await signedChallenge(sql, freshPair)
    const shortKeyStorage: Storage = {
      ...storage,
      async put(key, source) {
        if (key.startsWith('studio-keys/')) {
          files.set(key, new Uint8Array(1))
          return
        }
        await storage.put(key, source)
      },
    }
    const shortApp = studioSync(sql, shortKeyStorage, syncScope)
    expect((await shortApp.request('/open', {
      method: 'POST',
      body: JSON.stringify(freshBody),
    })).status).toBe(503)

    const expirePair = Keypair.random()
    const expireOpen = await studioSync(sql, storage, syncScope).request('/open', {
      method: 'POST',
      body: JSON.stringify(await signedChallenge(sql, expirePair)),
    })
    const expiredToken = (await expireOpen.json()).token
    const digest = createHash('sha256').update(expiredToken).digest('hex')
    await sql`update studio_sessions set expires_at=now()-interval '1 minute' where digest=${digest}`
    expect((await app.request('/revision', { headers: { Authorization: 'Bearer ' + expiredToken } })).status).toBe(401)

    const uploadPair = Keypair.random()
    const uploadSession = await signIn(sql, app, uploadPair)
    const object = await app.request('/objects', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + uploadSession },
      body: 'prune this object with enough bytes '.repeat(2),
    })
    const objectId = (await object.json()).id
    await sql`update studio_objects set discard_after=now()-interval '1 minute' where id=${objectId}`
    await sql`update studio_sessions set expires_at=now()-interval '1 minute' where wallet=${uploadPair.publicKey()}`
    await pruneStudio(sql, storage)
    expect(files.has('studio/' + objectId + '.stpf')).toBe(false)
    expect((await sql`select * from studio_objects where id=${objectId}`).length).toBe(0)
    expect((await sql`select * from studio_sessions where wallet=${uploadPair.publicKey()}`).length).toBe(0)

    const failingStorage = {
      ...storage,
      async put(key: string, data: Uint8Array) {
        if (key.startsWith('studio/')) throw Error('simulated write failure')
        return storage.put(key, data)
      },
    }
    const failingApp = studioSync(sql, failingStorage, syncScope)
    const retrySession = await signIn(sql, failingApp, uploadPair)
    expect((await failingApp.request('/objects', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + retrySession },
      body: 'upload that fails storage put '.repeat(2),
    })).status).toBe(500)
    expect((await sql`select * from studio_objects where wallet=${uploadPair.publicKey()} and not ready`).length).toBe(0)

    const orphanId = '00000000-0000-4000-8000-000000000099'
    await sql`insert into studio_objects(id,wallet,bytes,ready,discard_after) values (${orphanId},${uploadPair.publicKey()},64,false,null)`
    await pruneStudio(sql, storage)
    expect((await sql`select * from studio_objects where id=${orphanId}`).length).toBe(0)
  } finally {
    await db.close()
  }
}, 20_000)

async function signedChallenge(sql: Sql, pair: Keypair) {
  const wallet = pair.publicKey()
  const { challengeText, nonceId } = await createNonce(sql, {
    wallet,
    action: 'sync_workspace',
    resourceId: wallet,
  }, syncScope)
  return {
    wallet,
    nonceId,
    signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex'),
  }
}

async function signIn(sql: Sql, app: ReturnType<typeof studioSync>, pair: Keypair) {
  const response = await app.request('/open', {
    method: 'POST',
    body: JSON.stringify(await signedChallenge(sql, pair)),
  })
  expect(response.status).toBe(200)
  return (await response.json()).token as string
}

test('supervisor enforces closed routes, limits, guest and owner sessions, quotas and gateway outcome mapping', async () => {
  const { db, sql, storage } = await createDatabase()
  const originalFetch = globalThis.fetch
  try {
    const env = {
      AI_BASE_URL: origin + '/v1/chat/completions/',
      AI_API_KEY: randomUUID(),
      AI_MODEL: 'gpt-6-luna',
    }
    const config = supervisorConfig(env)!
    const disabled = supervisor(sql, origin)
    expect((await (await disabled.request('/capabilities')).json()).enabled).toBe(false)
    expect((await disabled.request('/vectors')).status).toBe(404)
    expect((await disabled.request('/session')).status).toBe(401)
    const disabledTurn = await disabled.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), action: 'search', prompt: 'music' }),
    })
    expect(disabledTurn.status).toBe(503)
    expect((await disabled.request('/encoder/anything')).status).toBe(404)

    const app = supervisor(sql, origin, config)
    const caps = await app.request('/capabilities')
    expect(caps.headers.get('cache-control')).toBe('private, no-store')
    const details = await caps.json()
    expect(details.enabled).toBe(true)
    expect(details.actions).toContain('search')
    const reused = await (await app.request('/capabilities', {
      headers: { 'X-Supervisor-Session': details.guest },
    })).json()
    expect(reused.guest).toBe(details.guest)
    const seed = Date.now() - 1000 + '.' + randomUUID()
    const expiredToken =
      seed +
      '.' +
      createHmac('sha256', config.key)
        .update('supervisor:' + seed)
        .digest('hex')
    const expired = await (await app.request('/capabilities', {
      headers: { 'X-Supervisor-Session': expiredToken },
    })).json()
    expect(expired.guest).not.toBe(expiredToken)
    expect((await app.request('/capabilities', {
      headers: { Origin: 'https://other.example.test' },
    })).status).toBe(403)
    expect((await app.request('/vectors')).status).toBe(200)
    expect(await (await app.request('/vectors')).json()).toEqual({
      revision,
      processing,
      rows: [],
    })

    const wallet = Keypair.random().publicKey()
    await sql`insert into studio_workspaces(wallet) values (${wallet}) on conflict do nothing`
    const token = 'a'.repeat(64)
    const digest = createHash('sha256').update(token).digest('hex')
    await sql`insert into studio_sessions values (${digest},${wallet},now()+interval '1 hour')`
    const ownerHeader = { Authorization: 'Bearer ' + token }
    expect((await app.request('/session', { headers: ownerHeader })).status).toBe(204)
    expect((await app.request('/session', { headers: { Authorization: 'Bearer ' + 'b'.repeat(64) } })).status).toBe(401)

    expect((await app.request('/unknown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).status).toBe(404)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    })).status).toBe(415)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    })).status).toBe(400)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), action: 'search', prompt: 'music' }),
    })).status).toBe(401)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer bad',
      },
      body: JSON.stringify({ id: randomUUID(), action: 'search', prompt: 'music' }),
    })).status).toBe(401)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Supervisor-Session': details.guest,
      },
      body: JSON.stringify({
        id: randomUUID(),
        action: 'preview',
        prompt: 'cut',
        clips: [{ number: 1, name: 'bass', start: 0, length: 3, gainPercent: 100 }],
      }),
    })).status).toBe(401)
    expect((await app.request('/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(4_100_001),
    })).status).toBe(413)
    expect((await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(17000),
    })).status).toBe(413)

    let responseMode: 'ok' | 'refused' | 'error' | 'malformed' = 'ok'
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(String((init?.headers as Record<string, string>)?.Authorization)).toContain('Bearer ')
      if (responseMode === 'refused') return new Response('bad', { status: 400 })
      if (responseMode === 'error') return new Response('down', { status: 503 })
      if (responseMode === 'malformed')
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '{"bad":true}' } }],
            usage: { total_tokens: 3 },
          }),
          { status: 200 },
        )
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  seconds: null,
                  reveal: null,
                  cueInstrument: null,
                  instruments: [],
                  preferences: ['warm'],
                  minBpm: null,
                  maxBpm: null,
                  key: null,
                  asset: null,
                  maxXlm: null,
                  edits: [],
                }),
              },
            },
          ],
          usage: { total_tokens: 12 },
        }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const input = { id: randomUUID(), action: 'search', prompt: 'warm strings' }
    const guestTurn = await app.request('/turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Supervisor-Session': details.guest,
      },
      body: JSON.stringify(input),
    })
    expect(guestTurn.status).toBe(200)
    expect(await guestTurn.json()).toEqual({
      id: input.id,
      proposal: expect.objectContaining({ preferences: ['warm'] }),
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const ownerTurn = await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({ ...input, id: randomUUID() }),
    })
    expect(ownerTurn.status).toBe(200)

    responseMode = 'refused'
    const refused = await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({ ...input, id: randomUUID() }),
    })
    expect(refused.status).toBe(422)
    expect(await refused.json()).toEqual({ error: 'refused' })

    responseMode = 'error'
    const providerError = await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({ ...input, id: randomUUID() }),
    })
    expect(providerError.status).toBe(502)
    expect(await providerError.json()).toEqual({ error: 'provider' })

    responseMode = 'malformed'
    const malformed = await app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({ ...input, id: randomUUID() }),
    })
    expect(malformed.status).toBe(502)

    const abort = new AbortController()
    abort.abort()
    const aborted = supervisor(sql, origin, config, abort.signal)
    const abortedGuest = (await (await aborted.request('/capabilities')).json()).guest
    const timedOut = await aborted.request('/turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Supervisor-Session': abortedGuest,
      },
      body: JSON.stringify({ ...input, id: randomUUID() }),
    })
    expect(timedOut.status).toBe(504)
    expect(await timedOut.json()).toEqual({ error: 'timeout' })

    responseMode = 'ok'
    const { id: mediaId } = { id: randomUUID() }
    const badMedia = await app.request('/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({
        id: mediaId,
        kind: 'artwork',
        data: Buffer.from('not an image at all').toString('base64'),
      }),
    })
    expect(badMedia.status).toBe(422)
    expect(await badMedia.json()).toEqual({ error: 'media' })

    const noVideoApp = supervisor(
      sql,
      origin,
      supervisorConfig({ AI_BASE_URL: env.AI_BASE_URL, AI_API_KEY: env.AI_API_KEY, AI_MODEL: env.AI_MODEL }),
    )
    const noVideoResp = await noVideoApp.request('/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownerHeader },
      body: JSON.stringify({
        id: randomUUID(),
        kind: 'video',
        frames: 96000,
        data: Buffer.from('00000018667479706d703432', 'hex').toString('base64'),
      }),
    })
    expect(noVideoResp.status).toBe(503)
    expect(await noVideoResp.json()).toEqual({ error: 'disabled' })

    await sql`delete from supervisor_calls`
    expect(await reserve(sql, randomUUID(), 'actor', false)).toBeNull()
    expect(await reserve(sql, randomUUID(), 'actor', false)).toBe('busy')
    expect(await reserve(sql, randomUUID(), 'actor2', false)).toBeNull()
    expect(await reserve(sql, randomUUID(), 'actor3', false)).toBeNull()
    expect(await reserve(sql, randomUUID(), 'actor4', false)).toBe('busy')
    await sql`delete from supervisor_calls`
    const fixed = randomUUID()
    expect(await reserve(sql, fixed, 'quota', false)).toBeNull()
    expect(await reserve(sql, fixed, 'quota', false)).toBe('duplicate')
    await sql`update supervisor_calls set running=false`
    for (let i = 0; i < 4; i++) {
      expect(await reserve(sql, randomUUID(), 'quota', false)).toBeNull()
      await sql`update supervisor_calls set running=false`
    }
    expect(await reserve(sql, randomUUID(), 'quota', false)).toBe('quota')

    await sql`delete from supervisor_calls`
    const vectorsRow = await sql`select id from catalog_stems limit 1`
    expect(vectorsRow.length).toBe(0)

    void storage
  } finally {
    vi.stubGlobal('fetch', originalFetch)
    await db.close()
  }
}, 20_000)

test('media checks and provider parsing cover artwork, frame and video cue paths', async () => {
  const env = {
    AI_BASE_URL: origin + '/v1/chat/completions/',
    AI_API_KEY: randomUUID(),
    AI_MODEL: 'gpt-6-luna',
    AI_VIDEO_MODEL: 'gemini-3.5-flash-lite',
  }
  const config = supervisorConfig(env)!
  const originalFetch = globalThis.fetch
  try {
    const base64 = Buffer.alloc(32).toString('base64')
    const id = randomUUID()
    await expect(
      checkMedia(
        attachment.parse({ id, kind: 'artwork', data: Buffer.from('not a jpeg').toString('base64') }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(InvalidMedia)
    await expect(
      checkMedia(
        attachment.parse({
          id,
          kind: 'frames',
          frames: 100,
          images: [
            { frame: 20, data: base64 },
            { frame: 20, data: base64 },
          ],
        }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(InvalidMedia)
    await expect(
      checkMedia(
        attachment.parse({
          id,
          kind: 'frames',
          frames: 100,
          images: [
            { frame: 0, data: base64 },
            { frame: 100, data: base64 },
          ],
        }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(InvalidMedia)
    await expect(
      checkMedia(
        attachment.parse({ id, kind: 'video', frames: 96000, data: base64 }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(InvalidMedia)

    const parse = (times: Array<[number, string]>) =>
      parseCues(JSON.stringify(times.map(([seconds, label]) => ({ seconds, label }))), 192000)
    expect(parse([[0, 'Open'], [1.5, 'Next']])).toEqual([
      { frame: 0, name: 'Open' },
      { frame: 72000, name: 'Next' },
    ])
    expect(() => parse([])).toThrow()
    expect(() => parse([[0, '']])).toThrow()
    expect(() => parse([[0, 'x'.repeat(101)]])).toThrow()
    expect(() => parse([[2, 'A'], [1, 'B']])).toThrow()
    expect(() => parse([[5, 'Past end']])).toThrow()

    let mode: 'artwork' | 'frames' | 'video' | 'refuse' | 'invalid' = 'artwork'
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      if (mode === 'video' || body.generationConfig) {
        if (mode === 'refuse') {
          return new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }))
        }
        if (mode === 'invalid') {
          return new Response(JSON.stringify({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not-json' }] } }],
          }))
        }
        return new Response(JSON.stringify({
          candidates: [{
            finishReason: 'STOP',
            content: {
              parts: [
                { text: '[{"seconds":0,"label":"Opening"},' },
                { text: '{"seconds":1,"label":"Change"}]' },
                { text: 'ignored', thought: true },
              ],
            },
          }],
          usageMetadata: { totalTokenCount: 22 },
        }))
      }
      if (mode === 'refuse') {
        return new Response(JSON.stringify({
          choices: [{ finish_reason: 'length', message: { content: '[]' } }],
        }))
      }
      if (mode === 'invalid') {
        return new Response(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: '[]' } }],
        }))
      }
      if (body.messages?.[0]?.content?.[0]?.text?.includes('mood or instrument')) {
        return new Response(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: '["warm","strings"]' } }],
          usage: { total_tokens: 7 },
        }))
      }
      return new Response(JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: '[{"seconds":0,"label":"Opening"},{"seconds":1,"label":"Change"}]',
            },
          },
        ],
        usage: { total_tokens: 9 },
      }))
    }))

    const signal = new AbortController().signal
    const artwork = await analyze(
      config,
      attachment.parse({ id, kind: 'artwork', data: base64 }),
      signal,
    )
    expect(artwork).toEqual({ proposal: ['warm', 'strings'], tokens: 7 })

    const frames = await analyze(
      config,
      attachment.parse({
        id,
        kind: 'frames',
        frames: 96000,
        images: [
          { frame: 0, data: base64 },
          { frame: 48000, data: base64 },
        ],
      }),
      signal,
    )
    expect(frames).toEqual({
      proposal: [
        { frame: 0, name: 'Opening' },
        { frame: 48000, name: 'Change' },
      ],
      tokens: 9,
    })

    const video = await analyze(
      config,
      attachment.parse({ id, kind: 'video', frames: 96000, data: base64 }),
      signal,
    )
    expect(video).toEqual({
      proposal: [
        { frame: 0, name: 'Opening' },
        { frame: 48000, name: 'Change' },
      ],
      tokens: 22,
    })

    mode = 'refuse'
    await expect(
      analyze(config, attachment.parse({ id, kind: 'artwork', data: base64 }), signal),
    ).rejects.toBeInstanceOf(Refused)
    await expect(
      analyze(config, attachment.parse({ id, kind: 'video', frames: 96000, data: base64 }), signal),
    ).rejects.toBeInstanceOf(Refused)
    mode = 'invalid'
    await expect(
      analyze(config, attachment.parse({ id, kind: 'artwork', data: base64 }), signal),
    ).rejects.toThrow()
    await expect(
      analyze(config, attachment.parse({ id, kind: 'video', frames: 96000, data: base64 }), signal),
    ).rejects.toBeInstanceOf(Refused)
  } finally {
    vi.stubGlobal('fetch', originalFetch)
  }
})

test('vector refresh validates audio, stores embeddings, ignores failures and lists only valid rows', async () => {
  const { db, sql, storage } = await createDatabase()
  try {
    const stemId = randomUUID()
    const now = Math.floor(Date.now() / 1000)
    const preview = Buffer.alloc(44 + 2 * 100 * 2)
    preview.write('RIFF', 0, 'latin1')
    preview.writeUInt32LE(36 + 2 * 100 * 2, 4)
    preview.write('WAVEfmt ', 8, 'latin1')
    preview.writeUInt32LE(16, 16)
    preview.writeUInt16LE(1, 20)
    preview.writeUInt16LE(2, 22)
    preview.writeUInt32LE(48000, 24)
    preview.writeUInt32LE(192000, 28)
    preview.writeUInt16LE(4, 32)
    preview.writeUInt16LE(16, 34)
    preview.write('data', 36, 'latin1')
    preview.writeUInt32LE(2 * 100 * 2, 40)
    const checksum = createHash('sha256').update(preview).digest('hex')
    const key = 'previews/' + stemId + '.wav'
    await storage.put(key, new Uint8Array(preview))
    await sql`insert into catalog_stems(id,slot,title,artist_name,musician_key,payee_wallet,source_digest,frames,
      min_price_stroops,allowed_flags,valid_from,valid_until,agreement_text,agreement_digest,grant_signature,network_id,
      checkout_contract,object_key,seeded,preview_object_key,preview_sha256,channels,active,bpm)
      values(${stemId},0,'T','A','m','p',${'d'.repeat(64)},100,100,1,${now - 10},${now + 3600},'a',${'e'.repeat(64)},
      ${'g'.repeat(64)},${CATALOG.networkId},${CATALOG.checkout},${'catalog/' + stemId + '.wav'},false,
      ${key},${checksum},2,true,120)`

    const validVector = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0))
    const result = await refreshVectors(sql, storage, async () => validVector)
    expect(result).toEqual({ attempted: 1, failures: 0 })
    expect(await (await import('./vectors.ts')).vectors(sql)).toEqual({
      revision,
      processing,
      rows: [{ id: stemId, embedding: expect.any(Array) }],
    })

    await sql`delete from preview_vectors`
    const invalid = await refreshVectors(sql, storage, async () => Array(512).fill(0))
    expect(invalid).toEqual({ attempted: 1, failures: 1 })
    await sql`insert into preview_vectors(listing,checksum,revision,processing,embedding)
      values(${stemId},'wrong',${revision},${processing},${'{' + validVector.join(',') + '}'}::real[])`
    expect((await vectors(sql)).rows).toHaveLength(0)
    await sql`update preview_vectors set checksum=${checksum}`
    expect((await vectors(sql)).rows).toHaveLength(1)

    await storage.put(key, new Uint8Array(3))
    const truncated = await refreshVectors(sql, storage, async () => validVector)
    expect(truncated).toEqual({ attempted: 0, failures: 0 })
    await sql`delete from preview_vectors`
    const bad = await refreshVectors(sql, storage, async () => validVector)
    expect(bad).toEqual({ attempted: 1, failures: 1 })
  } finally {
    await db.close()
  }
}, 20_000)

test('R2 storage streams validated uploads, handles multipart and aborts failed uploads', async () => {
  const calls: unknown[] = []
  let mode: 'ok' | 'noBody' | 'empty' | 'tooLarge' | 'truncated' | 'noUploadId' | 'noETag' | 'partFail' = 'ok'
  let bytes = new Uint8Array([1, 2, 3])
  const destroyed = vi.fn()
  const client = {
    async send(command: unknown) {
      calls.push(command)
      if (command instanceof GetObjectCommand) {
        if (mode === 'noBody') return { Body: undefined }
        return {
          ContentLength: mode === 'empty' ? 0 : mode === 'tooLarge' ? previewLimit + 1 : mode === 'truncated' ? 9 : bytes.length,
          Body: {
            transformToByteArray: async () => bytes,
            destroy: destroyed,
          },
        }
      }
      if (command instanceof CreateMultipartUploadCommand) {
        return mode === 'noUploadId' ? { UploadId: undefined } : { UploadId: 'upload-1' }
      }
      if (command instanceof UploadPartCommand) {
        if (mode === 'partFail') throw new Error('upload failed')
        return mode === 'noETag'
          ? { ETag: undefined }
          : { ETag: 'etag-' + command.input.PartNumber }
      }
      if (command instanceof AbortMultipartUploadCommand) {
        if (mode === 'noUploadId') {
          const err = new Error('not found')
          err.name = 'NoSuchUpload'
          throw err
        }
        throw new Error('abort failed')
      }
      return {}
    },
  } as unknown as S3Client
  const storage = r2Storage(client, 'bucket')
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(await storage.get('previews/a.wav')).toEqual(bytes)
    mode = 'noBody'
    await expect(storage.get('previews/a.wav')).rejects.toThrow('Invalid audio object')
    mode = 'empty'
    await expect(storage.get('previews/a.wav')).rejects.toThrow('Invalid audio object')
    mode = 'tooLarge'
    await expect(storage.get('previews/a.wav')).rejects.toThrow('Invalid audio object')
    expect(destroyed).toHaveBeenCalled()
    mode = 'truncated'
    await expect(storage.get('previews/a.wav')).rejects.toThrow('Truncated audio object')
    mode = 'ok'

    calls.length = 0
    const small = new Uint8Array(64)
    await storage.put('previews/small.wav', small)
    expect(calls[0]).toBeInstanceOf(PutObjectCommand)
    expect(calls[0]).toMatchObject({
      input: { Key: 'previews/small.wav', ContentType: 'audio/wav', IfNoneMatch: '*' },
    })
    expect((calls[0] as { input: { ContentMD5: string } }).input.ContentMD5).toBeTruthy()

    calls.length = 0
    await storage.put('studio/small.stpf', small)
    expect((calls[0] as PutObjectCommand).input.ContentType).toBe('application/octet-stream')

    calls.length = 0
    await expect(storage.put('previews/empty.wav', new Uint8Array(0))).rejects.toThrow('Empty audio object')
    await expect(storage.put('previews/too-big-buf.wav', new Uint8Array(previewLimit + 1))).rejects.toThrow('Audio object exceeds size limit')
    const eight = 8 * 1024 * 1024
    calls.length = 0
    await storage.put('previews/exact-eight.wav', new Uint8Array(eight))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBeInstanceOf(PutObjectCommand)
    calls.length = 0
    await storage.put('previews/sixteen.wav', new Uint8Array(2 * eight))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toBeInstanceOf(PutObjectCommand)
    calls.length = 0
    await storage.put('previews/buf-multi.wav', new Uint8Array(2 * eight + 10))
    expect(calls.some((c) => c instanceof CreateMultipartUploadCommand)).toBe(true)
    expect(calls.filter((c) => c instanceof UploadPartCommand)).toHaveLength(3)
    const completeBuf = calls.find((c) => c instanceof CompleteMultipartUploadCommand) as CompleteMultipartUploadCommand
    expect(completeBuf.input.MultipartUpload?.Parts?.map((p) => p.PartNumber)).toEqual([1, 2, 3])
    calls.length = 0
    mode = 'noUploadId'
    await expect(storage.put('previews/buf-multi.wav', new Uint8Array(2 * eight + 10))).rejects.toThrow('Missing multipart upload ID')
    mode = 'noETag'
    await expect(storage.put('previews/buf-multi.wav', new Uint8Array(2 * eight + 10))).rejects.toThrow('Missing part receipt')
    calls.length = 0
    mode = 'partFail'
    await expect(storage.put('previews/buf-multi.wav', new Uint8Array(2 * eight + 10))).rejects.toThrow('upload failed')
    expect(calls.some((c) => c instanceof AbortMultipartUploadCommand)).toBe(true)
    mode = 'ok'
    calls.length = 0
    await storage.put('previews/stream.wav', (async function* () {
      yield new Uint8Array(100)
    })())
    expect(calls[0]).toBeInstanceOf(PutObjectCommand)

    calls.length = 0
    await storage.put('previews/multi.wav', (async function* () {
      yield new Uint8Array(eight + 10)
      yield new Uint8Array(5)
    })())
    expect(calls.some((c) => c instanceof CreateMultipartUploadCommand)).toBe(true)
    expect(calls.filter((c) => c instanceof UploadPartCommand)).toHaveLength(2)
    expect(calls.some((c) => c instanceof CompleteMultipartUploadCommand)).toBe(true)

    calls.length = 0
    mode = 'noUploadId'
    await expect(storage.put('previews/multi.wav', (async function* () {
      yield new Uint8Array(eight + 1)
    })())).rejects.toThrow('Missing multipart upload ID')
    mode = 'noETag'
    await expect(storage.put('previews/multi.wav', (async function* () {
      yield new Uint8Array(eight + 1)
    })())).rejects.toThrow('Missing part receipt')
    calls.length = 0
    mode = 'partFail'
    await expect(storage.put('previews/multi.wav', (async function* () {
      yield new Uint8Array(eight + 1)
    })())).rejects.toThrow('upload failed')
    expect(calls.some((c) => c instanceof AbortMultipartUploadCommand)).toBe(true)
    expect(error).toHaveBeenCalled()

    calls.length = 0
    await storage.remove('previews/small.wav')
    expect(calls[0]).toBeInstanceOf(DeleteObjectCommand)

    calls.length = 0
    await expect(storage.put('previews/too-big.wav', (async function* () {
      yield new Uint8Array(previewLimit + 1)
    })())).rejects.toThrow('Audio object exceeds size limit')

    calls.length = 0
    mode = 'ok'
    expect(await storage.createMultipart!('reviews/id/0.wav')).toBe('upload-1')
    expect(await storage.uploadPart!('reviews/id/0.wav', 'upload-1', 1, new Uint8Array(64))).toBe('etag-1')
    await expect(storage.uploadPart!('reviews/id/0.wav', 'upload-1', 1, new Uint8Array(0))).rejects.toThrow('Invalid multipart part size')
    await expect(storage.uploadPart!('reviews/id/0.wav', 'upload-1', 1, new Uint8Array(eight + 1))).rejects.toThrow('Invalid multipart part size')
    await storage.completeMultipart!('reviews/id/0.wav', 'upload-1', [
      { partNumber: 2, etag: 'etag-2' },
      { partNumber: 1, etag: 'etag-1' },
    ])
    const doneComplete = calls.find((c) => c instanceof CompleteMultipartUploadCommand) as CompleteMultipartUploadCommand
    expect(doneComplete.input.MultipartUpload?.Parts?.map((p) => p.PartNumber)).toEqual([1, 2])
    await expect(storage.abortMultipart!('reviews/id/0.wav', 'upload-1')).rejects.toThrow('abort failed')
    mode = 'noUploadId'
    await storage.abortMultipart!('reviews/id/0.wav', 'upload-1')
    expect(calls.some((c) => c instanceof AbortMultipartUploadCommand)).toBe(true)
  } finally {
    error.mockRestore()
  }
})

test('hosted receipt store preserves captures, fences leases, retries, blocks and cleans up', async () => {
  const { db, sql } = await createDatabase()
  try {
    const store = await receiptStore(sql)
    expect(await store.ready()).toBe(true)
    store.close()
    const now = 10_000_000
    const hash = 'a'.repeat(64)
    const hash2 = 'b'.repeat(64)
    const record = {
      txHash: hash,
      feeStroops: '100',
      ledger: 42,
      envelopeXdr: 'e',
      resultXdr: 'r',
      resultMetaXdr: 'm',
    }
    expect((await store.register('profile-a', hash, now)).state).toBe('pending_rpc')
    expect((await store.register('profile-a', hash, now)).state).toBe('pending_rpc')
    expect(await store.get('profile-a', hash)).toMatchObject({ txHash: hash, state: 'pending_rpc' })
    expect(await store.get('profile-a', 'missing')).toBeUndefined()
    expect(await store.bundle('profile-a', hash)).toBeUndefined()

    const firstLease = (await store.claim(now))!
    expect(firstLease.profile).toBe('profile-a')
    await store.release(firstLease)
    expect((await store.get('profile-a', hash))?.state).toBe('pending_rpc')
    const otherProfile = await store.register('profile-b', hash2, now)
    expect(otherProfile.state).toBe('pending_rpc')
    const onlyA = await receiptStore(sql, 'profile-a')
    const job = (await onlyA.claim(now))!
    expect(job.profile).toBe('profile-a')
    await expect(onlyA.captured(job, { ...record, txHash: hash2 }, now)).rejects.toThrow('Invalid capture')
    await expect(onlyA.captured(job, { ...record, ledger: 0 }, now)).rejects.toThrow('Invalid capture')
    await expect(onlyA.publish(job, 'proof', now)).rejects.toThrow('Missing proof')
    expect(await onlyA.captured(job, record, now + 5)).toBe(true)
    expect((await onlyA.get('profile-a', hash))?.state).toBe('waiting_archive')
    const staleLease = (await onlyA.claim(now + 5))!
    expect(staleLease.capture).toEqual(record)
    expect(await onlyA.retry(staleLease, 'unavailable', now + 5)).toBe(true)
    const retried = (await onlyA.get('profile-a', hash))!
    expect(retried.state).toBe('waiting_archive')
    expect(retried.attempts).toBe(1)
    const claimAt = now + 10_000_000
    const waiting = (await onlyA.claim(claimAt))!
    expect(waiting.capture).toEqual(record)
    expect(await onlyA.publish(waiting, 'proof-bundle', claimAt)).toBe(true)
    expect(await onlyA.bundle('profile-a', hash)).toBe('proof-bundle')
    expect(await onlyA.block(waiting, 'failed', claimAt)).toBe(false)
    expect((await onlyA.get('profile-a', hash))?.state).toBe('available')

    const rejected = (await store.claim(claimAt))!
    expect(rejected.profile).toBe('profile-b')
    const record2 = { ...record, txHash: hash2, ledger: 43 }
    expect(await onlyA.captured(rejected, record2, claimAt)).toBe(true)
    const reclaimed = (await store.claim(claimAt))!
    expect(reclaimed.capture?.ledger).toBe(43)
    expect(await store.publish(reclaimed, 'bundle-b', claimAt)).toBe(true)

    const missing = 'c'.repeat(64)
    await onlyA.register('profile-a', missing, claimAt)
    const pendingJob = (await onlyA.claim(claimAt))!
    expect(pendingJob.profile).toBe('profile-a')
    await onlyA.release(pendingJob)
    await onlyA.cleanup(claimAt + 86_400_000)
    expect((await onlyA.get('profile-a', missing))?.reason).toBe('unobserved')
    expect((await onlyA.register('profile-a', missing, claimAt + 86_400_000)).state).toBe('pending_rpc')
    const resumed = (await onlyA.claim(claimAt + 86_400_000))!
    expect(await onlyA.block(resumed, 'failed', claimAt + 86_400_000)).toBe(true)
    expect((await onlyA.register('profile-a', missing, claimAt + 86_400_000)).state).toBe('blocked')

    const epochStore = await receiptStore(sql, 'profile-e')
    await epochStore.register('profile-e', 'd'.repeat(64), claimAt)
    expect((await epochStore.claim(claimAt))?.profile).toBe('profile-e')
    expect(await epochStore.claim(claimAt + LEASE_MS - 1)).toBeUndefined()
  } finally {
    await db.close()
  }
}, 20_000)

test('hosted receipts runs the API with a notifying store and worker lifecycle', async () => {
  const { db, sql } = await createDatabase()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    vi.mocked(workOnce).mockReset()
    vi.mocked(workOnce)
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('worker down'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
    const controller = new AbortController()
    const api = await hostedReceipts(sql, origin, controller.signal, {
      profile: ARRANGEMENT.epoch,
      checkout: ARRANGEMENT.checkout,
    })
    expect(checkBinary).toHaveBeenCalled()
    expect((await api.request('/ready')).status).toBe(200)

    // Let the loop hit the throwing worker step, then register through the API to wake the waiter.
    await vi.waitFor(() => expect(workOnce).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    const hash = 'e'.repeat(64)
    const registered = await api.request('/v1/receipts/' + ARRANGEMENT.epoch + '/' + hash, {
      method: 'PUT',
      headers: { Origin: origin },
    })
    expect(registered.status).toBe(202)
    await vi.waitFor(() => expect(workOnce).toHaveBeenCalledTimes(3))

    // The next wait ends by timeout before aborting the loop.
    await vi.waitFor(() => expect(workOnce).toHaveBeenCalledTimes(4), { timeout: 4000 })
    controller.abort()
    expect(error).toHaveBeenCalledWith('Hosted receipt worker unavailable')
    await Promise.resolve()

    // Already-aborted signal exits the wait immediately when the worker aborts mid-loop.
    const secondController = new AbortController()
    vi.mocked(workOnce).mockImplementationOnce(async () => {
      secondController.abort()
      return false
    })
    const second = await hostedReceipts(sql, origin, secondController.signal, {
      profile: ARRANGEMENT.epoch,
      checkout: ARRANGEMENT.checkout,
    })
    expect((await second.request('/ready')).status).toBe(200)
    await Promise.resolve()
    secondController.abort()
    await Promise.resolve()
  } finally {
    error.mockRestore()
    await db.close()
  }
}, 20_000)

test('hostedReceipts shares one worker coordinator across multiple enrolled profiles', async () => {
  const { db, sql } = await createDatabase()
  try {
    vi.mocked(workOnce).mockReset()
    const seenProfiles: string[] = []
    vi.mocked(workOnce).mockImplementation(async (scopedStore, profile) => {
      const job = await scopedStore.claim(Date.now())
      if (!job) return false
      seenProfiles.push(`${profile.profile}:${job.txHash}`)
      await scopedStore.block(job, 'failed', Date.now())
      return true
    })
    const controller = new AbortController()
    const a = await hostedReceipts(sql, origin, controller.signal, {
      profile: TESTNET.epoch,
      checkout: TESTNET.checkout,
    })
    const b = await hostedReceipts(sql, origin, controller.signal, {
      profile: ARRANGEMENT.epoch,
      checkout: ARRANGEMENT.checkout,
    })
    const hashA = '1'.repeat(64)
    const hashB = '2'.repeat(64)
    expect((await a.request(`/v1/receipts/${TESTNET.epoch}/${hashA}`, {
      method: 'PUT', headers: { Origin: origin },
    })).status).toBe(202)
    expect((await b.request(`/v1/receipts/${ARRANGEMENT.epoch}/${hashB}`, {
      method: 'PUT', headers: { Origin: origin },
    })).status).toBe(202)
    await vi.waitFor(() => {
      expect(seenProfiles).toContain(`${TESTNET.epoch}:${hashA}`)
      expect(seenProfiles).toContain(`${ARRANGEMENT.epoch}:${hashB}`)
    }, { timeout: 5000 })
    controller.abort()
    await Promise.resolve()
  } finally {
    await db.close()
  }
}, 20_000)
