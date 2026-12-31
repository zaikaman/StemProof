import { readFile, readdir, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { hash } from 'node:crypto'
import { arrangementSeeds, validateRecording } from '../apps/workspace-service/src/catalog.ts'
import { CATALOG as ARRANGEMENT } from '../packages/stellar/src/deployment.ts'
import { importRecording } from '../generated/stemproof.js'

// Package only the scanned browser outputs. Reuse the original WAVs and
// evidence in fixtures/ so there is only one copy of each example in Git.
const site = process.env.STEMPROOF_DEMO_SITE ?? 'dist/product/studio'
const files = ['index.html', 'studio/index.html', 'favicon.ico', 'favicon.svg',
  'integrations/verify.tgz', 'integrations/SHA256SUMS', 'integrations/browser.ts',
  'integrations/intake.mjs', 'integrations/cli.mjs', 'integrations/receiver.mjs',
  'downloads/verifier.html', 'downloads/studio-offline.html', 'downloads/EXAMPLE-SHA256SUMS']
for (const name of (await readdir(join(site, 'assets'))).sort()) {
  if (!/^[\w.-]+\.(js|mjs|css|wasm|mp3|woff2|ttf|webp|zkey)$/.test(name)) throw Error('Review asset ' + name)
  files.push('assets/' + name)
}
const entries = {}
for (const path of files) entries[path] = await readFile(join(site, path), 'base64')
const sums = (await readFile(join(site, 'downloads/SHA256SUMS'), 'utf8'))
  .split('\n').filter(line => line.endsWith('.html')).join('\n') + '\n'
entries['downloads/SHA256SUMS'] = Buffer.from(sums).toString('base64')
const catalog = []
for (const { audio, seeded = true, ...metadata } of arrangementSeeds().reverse()) {
  if (!/^audio\/[a-z0-9-]+\.wav$/.test(audio)) throw Error('Review recording ' + audio)
  const bytes = await readFile(join('fixtures', audio))
  const row = validateRecording(metadata, bytes, ARRANGEMENT)
  const { offset } = JSON.parse(importRecording(bytes))
  // Stable, demo-only UUIDv8 keeps local favorites valid across restarts.
  const digest = hash('sha256', row.grantSignature)
  const id = [digest.slice(0,8), digest.slice(8,12), '8' + digest.slice(13,16),
    '8' + digest.slice(17,20), digest.slice(20,32)].join('-')
  delete row.grant.slot
  const listing = { ...row, id, seeded, active: true, durationSeconds: row.frames / 48000 }
  catalog.push({ listing, audio, offset, checksum: hash('sha256', bytes) })
}
const archive = gzipSync(JSON.stringify({ entries, catalog }), { level: 9 })
await writeFile('demo/browser.json.gz', archive)
const notices = await readFile('demo/notices.zip')
await writeFile('demo/SHA256SUMS', hash('sha256', archive) + '  browser.json.gz\n' +
  hash('sha256', notices) + '  notices.zip\n')
