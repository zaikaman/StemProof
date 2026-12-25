import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import postgres from 'postgres'
import { catalog, seedDefaultStems } from '../src/catalog.ts'
import { workspace } from '../src/workspace.ts'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'

// The dev launcher and storage CI supply their own disposable server.
async function connectCatalog(port) {
  assert(Number.isInteger(port) && port > 1024 && port !== 5432)
  const sql = postgres({
    idle_timeout: 0,
    max_lifetime: 0,
    host: '127.0.0.1',
    port,
    username: 'postgres',
    database: 'postgres',
    password: process.env.PGTESTPASSWORD ?? '',
    max: 1,
    onnotice: () => {},
  })
  const [row] = await sql.unsafe(
    "select current_setting('server_version_num')::int as version, current_setting('data_directory') as path",
  )
  assert.equal(Math.floor(row.version / 10000), 17)
  if (process.argv.includes('--docker')) assert.equal(row.path, '/var/lib/postgresql/data')
  else assert.match(row.path, /stemproof-v2-[a-z0-9-]+-pg$/)
  const schema = 'catalog_' + crypto.randomUUID().replaceAll('-', '')
  await sql.unsafe('create schema ' + schema)
  await sql.unsafe('set search_path to ' + schema)
  return sql
}

async function checkCatalog(sql, storage, origin) {
  await seedDefaultStems(sql, storage)
  await seedDefaultStems(sql, storage)

  const check = catalog(sql, storage, origin)
  const capabilities = await (await check.request('/api/v2/capabilities')).json()
  assert.equal(capabilities.auditionPreviews, true)
  const all = await (await check.request('/api/v2/stems')).json()
  const seedCount = JSON.parse(await readFile('fixtures/catalog.json', 'utf8')).length
  assert.equal(all.length, seedCount)
  for (const s of all) assert.equal((await check.request('/api/v2/stems/' + s.id + '/preview')).status, 200)
  for (const id of [all[0].id, crypto.randomUUID(), 'invalid']) {
    const response = await check.request('/api/v2/stems/' + id + '/original', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(response.status, 403)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), { error: 'Original access denied' })
  }
  const denied = await check.request('/api/v2/reviews/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(denied.status, 403)
  assert.deepEqual(await denied.json(), { error: 'Unauthorized' })
  const metadata = {
    wallet: 'invalid', nonceId: crypto.randomUUID(), signature: 'invalid',
    projectTitle: 'Intake', campaignLabel: '', expiresInHours: 1, deliverableAllowed: false,
    versions: [{ versionNumber: 1, label: 'A', notes: '', recipeHex: '0100' + '00'.repeat(55), durationSeconds: 1 }],
  }
  for (const extra of [-1,0,1]) {
    const form = new FormData()
    form.set('metadata', JSON.stringify({...metadata,briefJson:'é'.repeat(65535) + 'a'.repeat(2 + extra)}))
    const result = await check.request('/api/v2/reviews',{method:'POST',body:form})
    assert.equal(result.status, extra > 0 ? 400 : 403)
    assert.deepEqual(await result.json(), {error:extra > 0 ? 'Invalid input' : 'Unauthorized'})
  }
  assert.equal((await sql`select * from review_uploads`).length,0)
  const invalid = new FormData()
  invalid.set('audio', new Blob([await readFile('fixtures/audio/drums.wav')]), 'bad.wav')
  invalid.set('metadata', JSON.stringify({ ...all[0], grantSignature: '00'.repeat(64) }))
  assert.equal((await check.request('/api/v2/stems', { method: 'POST', body: invalid })).status, 400)
  assert.equal((await check.request('/api/v2/orders?payer=invalid')).status, 400)
}

async function run(sql, storage, pilot) {
  const origin = pilot ? 'http://127.0.0.1:5279' : process.env.STUDIO_ORIGIN ?? 'http://127.0.0.1:5173'
  await checkCatalog(sql, storage, origin)
  if (process.argv.includes('--check')) {
    if (process.argv.includes('--s3-port')) {
      const { checkStorage } = await import('./reviewStorage.mjs')
      await checkStorage(sql, storage.dir, Number(process.argv[process.argv.indexOf('--s3-port') + 1]))
    }
    console.log('Verified catalog seeding, preview downloads and input rejection')
    return
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA)
    process.env.EXNODE_PATH ??= join(process.env.LOCALAPPDATA, 'StemProof/tools/bin/exnode.exe')
  if(pilot||process.argv.includes('--settle'))process.env.REVIEW_SIGNING_SEED=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  const ctrl = new AbortController()
  const app = await workspace(sql,storage,origin,ctrl.signal)
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: pilot ? 0 : Number(process.env.STUDIO_API_PORT ?? 8788) })
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    if (pilot) {
      const { rehearse } = await import('./session.live.mjs')
      await rehearse(base, origin)
    } else if (process.argv.includes('--settle')) {
      const { settle } = await import('./settle.live.mjs')
      await settle(base, process.argv[process.argv.indexOf('--settle') + 1])
    } else {
      console.log('Catalog ready', storage.dir)
      process.send?.('ready')
      await new Promise(resolve => {
        for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, resolve)
      })
    }
  } finally {
    ctrl.abort()
    server.close()
  }
}

const pg = process.argv.length === 2 ? await startDisposablePostgres(true) : undefined
const sql = pg?.sql ?? await connectCatalog(Number(process.argv[2]))
try {
  const [{ version }] = await sql`select current_setting('server_version_num')::int as version`
  assert.equal(Math.floor(version / 10000), 17)
  const storage = await createTempStorage()
  try {
    await run(sql, storage, Boolean(pg))
  } finally { await storage.cleanup() }
} finally {
  if (pg) await pg.stop()
  else await sql.end()
}
