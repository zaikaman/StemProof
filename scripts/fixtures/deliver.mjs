// Local acceptance for the cleared original A only. No wallet or network access.
// Omit the digest for immutable replay. Signing requires separate operator approval.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import {
  initSync,
  review,
  DeliveryContext,
  importMono,
  renderMix,
  editionDigest,
} from '../../generated/stemproof.js'

const [destination, approval] = process.argv.slice(2)
assert(
  destination && process.argv.length <= 4,
  'Supply a new local directory and optionally the approved edition digest.',
)
const read = (path) => readFileSync('fixtures/' + path)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const index = JSON.parse(read('index.json'))
for (const { path, sha256 } of [...index.files, ...index.artifacts])
  assert.equal(sha(read(path)), sha256, path)
const policy = read('trust/policy.json'),
  validators = read('trust/validators.toml'),
  brief = read('briefs/a.json')
const proof = read('receipts/a/proof.json'),
  original = read('masters/a.wav')
initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const inspect = (wav, backup) => JSON.parse(review(wav, backup, brief, policy, validators))
const { manifest, report } = inspect(original)
assert.equal(report.overall, 'pass')
assert.match(JSON.parse(policy).epoch, /^testnet-/)
const { edition } = manifest
const sources = ['drums', 'bass', 'keys'].map((part, i) => {
  const file = read('audio/' + part + '.wav')
  const { digest, frames, offset } = JSON.parse(importMono(file))
  assert.equal(manifest.purchase.items[i].source, digest)
  return file.subarray(offset, offset + 2 * frames)
})
const recipe = Buffer.from(edition.recipe, 'hex')
assert.equal(recipe[1], 0)
assert.equal(recipe.readUInt32BE(2), 15 * 48000)
const mix = renderMix(recipe, ...sources)
assert.equal(JSON.parse(mix.info).hash, edition.masterDigest)
const pcm = Buffer.from(mix.takePcm())
const payload = () => Buffer.from(JSON.stringify(manifest))
const digest = Buffer.from(editionDigest(payload())).toString('hex')
assert.equal(digest, report.context.editionDigest)
const ctx = new DeliveryContext(brief, policy, validators, proof)
const check = () => JSON.parse(ctx.inspect(payload(), ...sources))
assert(check().private)
const build = (mode) => Buffer.from(ctx.write(mode, payload(), ...sources))
assert.deepEqual(sha(build('private')), sha(original))
console.log({ digest, master: edition.masterDigest, ledger: report.context.ledger })
const out = resolve(destination)
mkdirSync(out)
try {
  if (approval) {
    assert.equal(approval, digest)
    const signed = execFileSync(
      'pwsh',
      ['-NoProfile', '-File', 'scripts/fixtures/demo-keys.ps1', 'sign', 'editor', digest],
      { encoding: 'utf8' },
    ).trim()
    assert.equal(signed, edition.signature)
    edition.signature = signed
  }
  assert(check().private)
  const clean = build('listening'),
    wav = build('private'),
    backup = build('backup')
  assert.equal(sha(wav), sha(original))
  assert.equal(sha(clean.subarray(44)), sha(pcm))
  assert.equal(sha(clean), sha(read('audio/mix.wav')))
  assert.equal(inspect(wav).report.overall, 'pass')
  assert.equal(inspect(wav, backup).report.overall, 'pass')
  assert.equal(inspect(clean, backup).report.overall, 'pass')
  assert.equal(inspect(read('masters/b.wav'), backup).report.overall, 'fail')
  for (const [name, data] of [
    ['a.wav', wav],
    ['stripped.wav', clean],
    ['a.stpf', backup],
  ]) {
    writeFileSync(resolve(out, name), data, { flag: 'wx' })
    console.log(name, data.length, sha(data))
  }
} finally {
  ctx.free()
}
