import { zKey } from 'snarkjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const dir = 'circuits/private-terms/'
const build = 'target/private-terms/'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const vk = await zKey.exportVerificationKey(dir + 'compliance.zkey')
assert.equal(vk.nPublic, 9)
const g1 = (p) => p.slice(0, 2)
const g2 = (p) => g1(p).flatMap(([a, b]) => [b, a])
const key = Buffer.concat(
  [
    ...g1(vk.vk_alpha_1),
    ...g2(vk.vk_beta_2),
    ...g2(vk.vk_gamma_2),
    ...g2(vk.vk_delta_2),
    ...vk.IC.flatMap(g1),
  ].map((n) => Buffer.from(BigInt(n).toString(16).padStart(64, '0'), 'hex')),
)
const wasm = readFileSync(build + 'compliance_js/compliance.wasm')
const manifest = {
  scheme: 'groth16-bn254',
  publicSignals: ['terms', 'brief', 'contextHi', 'contextLo', 'cx', 'cy', 'granted', 'start', 'end'],
  r1cs: sha(readFileSync(build + 'compliance.r1cs')),
  wasm: sha(wasm),
  provingParametersSha256: sha(readFileSync(dir + 'compliance.zkey')),
  vkHash: sha(key),
}
const pin = (file, bytes) => {
  if (process.argv.includes('--enroll')) writeFileSync(dir + file, bytes, { flag: 'wx' })
  else assert.ok(readFileSync(dir + file).equals(Buffer.from(bytes)), 'Pin mismatch for ' + file)
}
pin('vk.bin', key)
pin('compliance.wasm', wasm)
pin('vk.json', JSON.stringify(vk, null, 2) + '\n')
pin('vk-manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest)
process.exit(0)
