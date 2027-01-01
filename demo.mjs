import { exampleSource } from './scripts/example-source.ts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, hash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { localCatalog } from './scripts/demo-catalog.mjs'

const args = process.argv.slice(2)
const explicitPort = args.includes('-Port')
let port = 5173
let browserCheck = false
let check = false
let open = true
while (args.length) {
  const arg = args.shift()
  if (arg === '-Check') check = true
  else if (arg === '-BrowserCheck') browserCheck = check = true
  else if (arg === '-NoOpen') open = false
  else if (arg === '-Port') {
    port = Number(args.shift())
    assert(Number.isInteger(port) && port >= 1024 && port <= 65535, 'Expected port 1024–65535')
  } else throw Error('Usage: node demo.mjs [-NoOpen] [-Check | -BrowserCheck] [-Port 5307]')
}

const DEMO_RELEASE_TAG = 'v1.2.3'
const DEFAULT_CAPSULE_URL = `https://github.com/zaikaman/StemProof/releases/download/${DEMO_RELEASE_TAG}/browser.json.gz`
const MAX_CAPSULE_BYTES = 256 * 1024 * 1024

function parseChecksumLine(line, filename) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line)
  assert(match && match[2] === filename, `Invalid checksum entry for ${filename} in demo/SHA256SUMS.`)
  return match[1]
}

function assertAllowedCapsuleUrl(raw) {
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw Error(`Invalid demo capsule URL: ${raw}`)
  }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw Error(`Demo capsule URL must use HTTPS (got ${parsed.protocol}): ${raw}`)
  }
  return parsed.href
}

async function loadOrFetchCapsule(expectedSha256) {
  const target = fileURLToPath(new URL('demo/browser.json.gz', import.meta.url))
  try {
    const existing = await readFile(target)
    const actual = hash('sha256', existing)
    assert.equal(actual, expectedSha256,
      `Demo checksum mismatch for demo/browser.json.gz (expected ${expectedSha256}, got ${actual}). Delete demo/browser.json.gz to re-fetch or rebuild with pnpm demo:package.`)
    return existing
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  const capsuleUrl = assertAllowedCapsuleUrl(process.env.STEMPROOF_DEMO_URL || DEFAULT_CAPSULE_URL)
  const tempPath = fileURLToPath(new URL(`demo/.browser.json.gz.${process.pid}.tmp`, import.meta.url))
  console.log(`Fetching demo capsule from ${capsuleUrl} ...`)
  let file
  try {
    const response = await fetch(capsuleUrl, { signal: AbortSignal.timeout(180_000) })
    if (!response.ok || !response.body) {
      throw Error(`HTTP ${response.status} ${response.statusText}`)
    }
    assertAllowedCapsuleUrl(response.url || capsuleUrl)
    const contentLength = Number(response.headers.get('content-length') || '0')
    if (Number.isFinite(contentLength) && contentLength > MAX_CAPSULE_BYTES) {
      throw Error(`Demo capsule exceeds ${MAX_CAPSULE_BYTES} byte limit`)
    }
    const digest = createHash('sha256')
    const chunks = []
    let total = 0
    file = createWriteStream(tempPath, { flags: 'wx' })
    const reader = response.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_CAPSULE_BYTES) {
        await reader.cancel()
        throw Error(`Demo capsule exceeds ${MAX_CAPSULE_BYTES} byte limit`)
      }
      digest.update(value)
      chunks.push(value)
      if (!file.write(value)) {
        await new Promise((resolve, reject) => {
          const onDrain = () => { file.off('error', onError); resolve() }
          const onError = (err) => { file.off('drain', onDrain); reject(err) }
          file.once('drain', onDrain)
          file.once('error', onError)
        })
      }
    }
    await new Promise((resolve, reject) => {
      file.end(err => (err ? reject(err) : resolve()))
    })
    file = undefined
    const actual = digest.digest('hex')
    if (actual !== expectedSha256) {
      throw Error(`Downloaded demo capsule SHA-256 mismatch (expected ${expectedSha256}, got ${actual})`)
    }
    await rename(tempPath, target)
    return Buffer.concat(chunks, total)
  } catch (error) {
    if (file) file.destroy()
    await rm(tempPath, { force: true })
    const detail = error instanceof Error ? error.message : String(error)
    throw Error(
      `Failed to fetch demo capsule from ${capsuleUrl} (${expectedSha256}): ${detail}. ` +
      'Ensure the release asset is published (or set STEMPROOF_DEMO_URL), or run pnpm demo:package locally.',
    )
  }
}

const read = path => readFile(new URL(path, import.meta.url))
const manifest = (await read('demo/SHA256SUMS')).toString().trim().split(/\r?\n/)
assert.equal(manifest.length, 2, 'Expected browser.json.gz and notices.zip in demo/SHA256SUMS.')
const expectedCapsule = parseChecksumLine(manifest[0], 'browser.json.gz')
const expectedNotices = parseChecksumLine(manifest[1], 'notices.zip')
assert.equal(hash('sha256', await read('demo/notices.zip')), expectedNotices,
  'Notices checksum mismatch. Restore demo/ from Git.')
const archive = await loadOrFetchCapsule(expectedCapsule)
const files = new Map()
const { entries, catalog } = JSON.parse(gunzipSync(archive))
for (const name of ['studio-offline.html', 'verifier.html']) {
  const html = Buffer.from(entries['downloads/' + name], 'base64')
  assert(html.includes("connect-src 'none'") && html.includes("default-src 'none'"), 'Offline CSP missing')
  assert(Buffer.from(entries['downloads/SHA256SUMS'], 'base64').toString().split('\n')
    .includes(hash('sha256', html) + '  ' + name), 'Offline checksum mismatch')
}
const lookup = localCatalog(catalog)
for (const [path, data] of Object.entries(entries)) {
  files.set('/' + path, Buffer.from(data, 'base64'))
}
const sums = files.get('/downloads/EXAMPLE-SHA256SUMS').toString().split('\n')
for (const path of JSON.parse(await read('scripts/example-files.json'))) {
  assert(/^[a-z0-9/-]+\.[a-z]+$/.test(path) && !path.startsWith('/'))
  const data = await read('fixtures/' + exampleSource(path))
  const name = path.startsWith('receipts/') ? 'proof-' + path.split('/')[1] + '.json' : path.split('/').pop()
  assert(sums.includes(hash('sha256', data) + '  ' + name), 'Demo fixture mismatch: ' + path)
  files.set('/examples/' + path, data)
}

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.zkey': 'application/octet-stream',
}
const host = '127.0.0.1'
const server = createServer((req, res) => {
  const [route, query] = req.url.split('?')
  const path = route.endsWith('/') ? route + 'index.html' : route
  if (req.headers.host !== host + ':' + port || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end()
    return
  }
  let result
  try {
    result = lookup(path, query)
  } catch (error) {
    console.error(error.message)
    res.writeHead(500).end()
    return
  }
  const data = result?.data ?? files.get(path)
  if (!data) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': result?.type || types[extname(path)] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; frame-ancestors 'none'; form-action 'none'",
  })
  res.end(data)
})
function listen(number) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(number, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
}
try {
  await listen(port)
} catch (error) {
  if (error.code !== 'EADDRINUSE') throw error
  if (explicitPort) {
    console.error('Port ' + port + ' is busy. Omit -Port to choose a free port automatically.')
    process.exit(1)
  }
  await listen(0)
  port = server.address().port
}
const origin = 'http://' + host + ':' + port
const url = origin + '/#listen'
console.log('StemProof · Stellar Testnet replay · PLONK checkout · ' + url)
if (check) {
  try {
    for (const season of ['spring', 'winter']) {
      const packet = files.get('/examples/compliance/' + season + '.stpf')
      const brief = files.get('/examples/compliance/' + season + '.txt').toString().trim()
      assert.equal(packet.subarray(0, 4).toString(), 'ZKPL')
      assert.equal(packet.subarray(196, 228).toString('hex'), brief)
      assert.equal(packet.subarray(1220, 1224).toString(), 'CONF')
    }
    if (browserCheck) await (await import('./scripts/check-demo.mjs')).checkDemo(origin)
    for (const [path, data] of files) {
      const response = await fetch(origin + path)
      assert(response.ok && data.equals(Buffer.from(await response.arrayBuffer())), path)
    }
    for (const path of ['/.env', '/package.json', '/fixtures/catalog.json', '/api/v2/capabilities']) {
      assert.equal((await fetch(origin + path)).status, 404)
    }
    const endpoint = origin + '/api/v3/stems'
    const rows = await (await fetch(endpoint + '?checkout=1')).json()
    assert(rows.length > 0 && rows.length === catalog.length)
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 404)
    assert.equal((await fetch(endpoint + '/' + rows[0].id + '/original')).status, 404)
    for (const row of rows) {
      const response = await fetch(endpoint + '/' + row.id + '/preview')
      assert.equal(response.status, 200)
      assert.equal((await response.arrayBuffer()).byteLength, 44 + row.channels * row.frames * 2)
    }
    console.log('Verified', files.size, 'local files,', rows.length, 'audition previews and restricted routes.')
  } finally {
    server.close()
  }
} else {
  console.log('Open the link in Chromium. Press Ctrl+C to stop.')
  if (open) {
    const [program, ...params] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
      : [process.platform === 'darwin' ? 'open' : 'xdg-open']
    const child = spawn(program, [...params, url], { stdio: 'ignore', windowsHide: true })
    child.on('error', () => console.log('Open manually:', url))
    child.unref()
  }
}
