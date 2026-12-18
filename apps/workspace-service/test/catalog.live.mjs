import postgres from 'postgres'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import assert from 'node:assert/strict'
import { catalog, seedDefaultStems } from '../src/catalog.ts'
import { hostedReceipts } from '../src/hostedReceipts.ts'
const port = Number(process.argv[2])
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
const dir = await mkdtemp(join(tmpdir(), 'stemproof-catalog-'))
const storage = {
  get: (key) => readFile(join(dir, encodeURIComponent(key))),
  put: (key, b) => writeFile(join(dir, encodeURIComponent(key)), b, { flag: 'wx' }),
  remove: (key) => rm(join(dir, encodeURIComponent(key)), { force: true }),
}

const origin = process.env.STUDIO_ORIGIN ?? 'http://127.0.0.1:5173'
await seedDefaultStems(sql, storage)
await seedDefaultStems(sql, storage)
const app = catalog(sql, storage, origin)
const check = catalog(sql, storage, origin)
const all = await (await check.request('/api/v2/stems')).json()
assert.equal(all.length, 4)
for (const s of all) assert.equal((await check.request('/api/v2/stems/' + s.id + '/audio')).status, 200)
const invalid = new FormData()
invalid.set('audio', new Blob([await readFile('fixtures/audio/drums.wav')]), 'bad.wav')
invalid.set('metadata', JSON.stringify({ ...all[0], grantSignature: '00'.repeat(64) }))
assert.equal((await check.request('/api/v2/stems', { method: 'POST', body: invalid })).status, 400)
assert.equal((await check.request('/api/v2/orders?payer=invalid')).status, 400)
if (process.argv.includes('--check')) {
  if (process.argv.includes('--s3-port')) {
    const { checkStorage } = await import('./reviewStorage.mjs')
    await checkStorage(sql, dir, Number(process.argv[process.argv.indexOf('--s3-port') + 1]))
  }
  await sql.end()
  console.log('Verified catalog seeding, downloaded PCM and input rejection')
} else {
  const ctrl = new AbortController()
  const receipts = await hostedReceipts(sql, origin, ctrl.signal)
  app.all('/v1/receipts/*', (c) => receipts.fetch(c.req.raw))
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 8788 }, () => {
    console.log('Catalog ready', dir)
    process.send?.('ready')
  })
  function stop() {
    ctrl.abort()
    server.close()
    void sql.end()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('disconnect', stop)

  if (process.argv.includes('--settle')) {
    try {
      const { settle } = await import('./settle.live.mjs')
      await settle(
        'http://127.0.0.1:8788',
        process.env.STUDIO_ORIGIN ?? origin,
        process.argv[process.argv.indexOf('--settle') + 1],
      )
    } finally {
      ctrl.abort()
      server.close()
      await sql.end()
    }
  }
}
