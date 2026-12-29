// Exercise the real gateway with a disposable database, temporary objects and an isolated browser.
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { parseEnv, promisify } from 'node:util'
import { once } from 'node:events'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { createServer } from 'vite'
import { supervisorConfig } from '../src/config.ts'
import { workspace } from '../src/workspace.ts'
import { seedDefaultStems } from '../src/catalog.ts'
import { refreshVectors } from '../src/vectors.ts'
import { loadEncoder } from '../prepare-vectors.mjs'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'

if (existsSync('.env')) {
  const local = parseEnv(readFileSync('.env', 'utf8'))
  for (const key of ['AI_BASE_URL', 'AI_MODEL', 'AI_VIDEO_MODEL', 'AI_API_KEY']) if (local[key]) process.env[key] ??= local[key]
}
if (!process.argv.includes('--live') || !supervisorConfig()) throw Error('Configure the gateway and pass --live.')
if (process.platform === 'win32')
  process.env.EXNODE_PATH ??= join(process.env.LOCALAPPDATA, 'StemProof/tools/bin/exnode.exe')
process.env.REVIEW_SIGNING_SEED = randomBytes(32).toString('hex')
const host = '127.0.0.1'
const origin = 'http://' + host + ':5342'
const encode = await loadEncoder()
const pg = await startDisposablePostgres()
const stop = new AbortController()
let server, site, storage
try {
  storage = await createTempStorage()
  await seedDefaultStems(pg.sql, storage)
  const app = await workspace(pg.sql, storage, origin, stop.signal)
  const { attempted, failures } = await refreshVectors(pg.sql, storage, encode)
  if (!attempted || failures) throw Error('Preview index failed')
  server = serve({ fetch: app.fetch, hostname: host, port: 0 })
  await once(server, 'listening')
  process.env.WORKSPACE_API_ORIGIN = 'http://' + host + ':' + server.address().port
  site = await createServer({ root: 'apps/studio', server: { host, port: 5342, strictPort: true } })
  await site.listen()
  const env = { ...process.env }
  for (const key of [
    'AI_API_KEY',
    'AI_MODEL',
    'AI_VIDEO_MODEL',
    'AI_BASE_URL',
    'DATABASE_URL',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'REVIEW_SIGNING_SEED',
  ])
    delete env[key]
  const run = promisify(execFile)
  for (const args of [
    ['scripts/check-preview-rank.mjs', process.env.WORKSPACE_API_ORIGIN],
    ['tests/live/supervisor.mjs', origin, '--live'],
  ]) {
    const { stdout } = await run(process.execPath, args, { env, windowsHide: true, timeout: 600000 })
    console.log(stdout)
  }
} finally {
  stop.abort()
  server?.close()
  await site?.close()
  await storage?.cleanup()
  await pg.stop()
}
