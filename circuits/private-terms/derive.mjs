import { zKey } from 'snarkjs'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const build = 'target/private-terms/'
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export async function derive(zkey) {
  const vk = await zKey.exportVerificationKey(zkey)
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
    provingParametersSha256: sha(readFileSync(zkey)),
    vkHash: sha(key),
  }
  return { manifest, key, vk, wasm }
}
