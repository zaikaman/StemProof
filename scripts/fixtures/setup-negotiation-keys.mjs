// Publishes real wallet-authorized P-256 negotiation device keys for the
// negotiable v4 demo musicians (v4-camila, v4-rohan) via the live workspace API.
// Private P-256 JWKs stay outside the repository under %LOCALAPPDATA%\StemProof\standing-v2.
//
// Usage:
//   node scripts/fixtures/setup-negotiation-keys.mjs [http://localhost:5173]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
import { authentic } from '../../packages/stellar/src/negotiation.ts'

const { Keypair } = createRequire(new URL('../../packages/stellar/package.json', import.meta.url))(
  '@stellar/stellar-sdk',
)

const apiOrigin = (process.argv[2] ?? 'http://localhost:5173').replace(/\/+$/, '')
const home = join(process.env.LOCALAPPDATA ?? '', 'StemProof')
const configDir = join(home, 'standing-v2')
const stellarBin = join(home, 'tools/bin/stellar.exe')
const keys = ['v4-camila', 'v4-rohan']

const statement = (wallet, point) =>
  ['StemProof/negotiation/1', ARRANGEMENT.networkId, ARRANGEMENT.checkout, 'Authorize private offers on this device', wallet, point].join('\n')

function loadKeypair(name) {
  const secret = execFileSync(stellarBin, ['keys', 'show', name, '--config-dir', configDir], { encoding: 'utf8' }).trim()
  return Keypair.fromSecret(secret)
}

async function loadOrCreateDevice(name, kp) {
  const file = join(configDir, `neg-${name}.json`)
  const wallet = kp.publicKey()
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (saved.wallet === wallet && authentic(wallet, saved.binding)) return saved
  }
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  const point = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('hex')
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const signature = Buffer.from(kp.signMessage(Buffer.from(statement(wallet, point), 'utf8'))).toString('hex')
  const binding = { point, signature }
  assert(authentic(wallet, binding), `Invalid negotiation key binding for ${name}`)
  const record = { wallet, binding, privateJwk }
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
  return record
}

const results = []
for (const name of keys) {
  const kp = loadKeypair(name)
  const { wallet, binding } = await loadOrCreateDevice(name, kp)
  const payload = JSON.stringify({ kind: 'license_inbox', offset: 0, publish: binding })
  const resourceId = createHash('sha256').update(payload).digest('hex')

  const nonceRes = await fetch(`${apiOrigin}/api/v3/auth/nonce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wallet, action: 'license_inbox', resourceId, payloadDigest: resourceId }),
  })
  assert.equal(nonceRes.status, 200, `Nonce failed for ${name}: HTTP ${nonceRes.status}`)
  const { nonceId, challengeText } = await nonceRes.json()
  assert(challengeText.startsWith('StemProof: authorize v2\n'), 'Unexpected challenge format')

  const sig = Buffer.from(kp.signMessage(Buffer.from(challengeText, 'utf8'))).toString('hex')
  const pubRes = await fetch(`${apiOrigin}/api/v3/permissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wallet, nonceId, signature: sig, payload }),
  })
  assert.equal(pubRes.status, 200, `Publish failed for ${name}: HTTP ${pubRes.status} ${await pubRes.text()}`)

  const checkRes = await fetch(`${apiOrigin}/api/v3/permissions/key/${wallet}`)
  assert.equal(checkRes.status, 200)
  const readback = await checkRes.json()
  assert(readback && readback.point === binding.point && authentic(wallet, readback), `Readback mismatch for ${name}`)
  results.push({ name, wallet, point: binding.point.slice(0, 18) + '...', published: true })
}
console.table(results)
