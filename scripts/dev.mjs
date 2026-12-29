import { parseEnv } from 'node:util'
import { execFileSync, fork, spawn } from 'node:child_process'
import { randomBytes,randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const catalogOnly = process.argv[2] === '--catalog-only'
const children = new Set()
let container
let stopping = false
const { promise: stopped, resolve: finish } = Promise.withResolvers()

function stop() {
  stopping = true
  finish()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

function monitor(child, name) {
  children.add(child)
  child.once('error', error => {
    console.error(error.message)
    process.exitCode = 1
    stop()
  })
  child.once('exit', (code, signal) => {
    children.delete(child)
    if (!stopping && signal !== 'SIGINT' && (code || name === 'Catalog')) {
      console.error(name + ' stopped unexpectedly.')
      process.exitCode = 1
    }
    stop()
  })
  return child
}

async function existingCatalog() {
  const response = await fetch('http://127.0.0.1:8788/api/v2/capabilities', {
    signal: AbortSignal.timeout(3000), redirect: 'error',
  }).catch(error => {
    if (error.cause?.code !== 'ECONNREFUSED') throw error
  })
  if (!response) return false
  const capabilities = response.ok && await response.json()
  if (!capabilities.catalogReady)
    throw Error('Port 8788 is in use by another service.')
  if (!capabilities.auditionPreviews)
    throw Error('The catalog on port 8788 lacks audition previews. Save any local work, stop the old catalog and rerun pnpm dev.')
  const supervisor = await fetch('http://127.0.0.1:8788/api/v3/supervisor/capabilities', {
    signal: AbortSignal.timeout(3000), redirect: 'error',
  })
  if (!supervisor.ok || typeof (await supervisor.json().catch(() => null))?.enabled !== 'boolean')
    console.warn('Supervisor is missing from the running catalog. Save your work before restarting the catalog. Restarting resets disposable orders and accounts.')
  // A catalog started before a seed change keeps its own disposable database.
  const stems = await fetch('http://127.0.0.1:8788/api/v2/stems', {
    signal: AbortSignal.timeout(3000), redirect: 'error',
  }).then(response => response.ok ? response.json() : [])
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')).length
  if (stems.length < seeds)
    console.warn('The catalog on port 8788 lists ' + stems.length + ' of ' + seeds +
      ' seeded stems. Stop it and rerun pnpm dev to seed the rest.')
  return true
}

function docker(args, env = process.env) {
  return execFileSync('docker', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
}

async function startCatalog() {
  const exnode = process.env.EXNODE_PATH || (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA, 'StemProof/tools/bin/exnode.exe')
    : resolve('bin/exnode'))
  if (!existsSync(exnode)) throw Error('Set EXNODE_PATH to the pinned exnode binary.')
  const password = randomUUID()
  console.log('Starting disposable PostgreSQL 17. Local listings and order history reset on restart.')
  container = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD', 'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325'],
    { ...process.env, POSTGRES_PASSWORD: password })
  const port = docker(['port', container, '5432/tcp']).split(':').at(-1)
  for (let attempt = 0; !stopping; attempt++) {
    try {
      docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'])
      break
    } catch {
      if (attempt >= 59) throw Error('PostgreSQL startup timed out.')
      await delay(500)
    }
  }
  if (stopping) return
  // Only the disposable service receives optional provider credentials.
  const local = existsSync('.env') ? parseEnv(readFileSync('.env','utf8')) : {}
  const ai = Object.fromEntries(['AI_BASE_URL','AI_MODEL','AI_VIDEO_MODEL','AI_API_KEY'].map(k=>[k,process.env[k] ?? local[k]]))
  const child = monitor(fork('apps/workspace-service/test/marketplace.live.mjs', [port, '--docker'], {
    env: { ...process.env, ...ai, REVIEW_SIGNING_SEED:process.env.REVIEW_SIGNING_SEED||randomBytes(32).toString('hex'), EXNODE_PATH: exnode, PGTESTPASSWORD: password,
      STUDIO_ORIGIN: process.env.STUDIO_ORIGIN || 'http://localhost:5173' },
  }), 'Catalog')
  await Promise.race([stopped, new Promise(resolve => child.once('message', resolve))])
}

try {
  if (!existsSync('generated/stemproof_bg.wasm') || !existsSync('generated/stemproof.js'))
    execFileSync('pwsh', ['-NoProfile', '-File', 'scripts/build-bindings.ps1'], { stdio: 'inherit' })
  if (!catalogOnly) execFileSync(process.execPath, ['scripts/build-sdk.mjs'], { stdio: 'inherit' })

  if (catalogOnly || !process.env.WORKSPACE_API_ORIGIN) {
    if (await existingCatalog()) {
      if (catalogOnly) throw Error('Catalog already running on port 8788.')
      console.log('Using the existing catalog on port 8788.')
    } else await startCatalog()
  }
  if (!catalogOnly && !stopping) {
    const vite = new URL('./bin/vite.js', import.meta.resolve('vite/package.json'))
    monitor(spawn(process.execPath, [fileURLToPath(vite), ...process.argv.slice(2)], {
      cwd: 'apps/verifier', stdio: 'inherit',
    }), 'Vite')
  }
  await stopped
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  stopping = true
  for (const child of children) child.kill()
  if (container) docker(['stop', container])
}
