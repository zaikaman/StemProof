import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync as read, writeFileSync, existsSync } from 'node:fs'
import { curves, plonk, powersOfTau, zKey } from 'snarkjs'
import { sha } from '../derive.mjs'
import { provePlonk } from '../prove.ts'
import input from '../tests/input.json' with { type: 'json' }
import circuit from '../vk-manifest.json' with { type: 'json' }

const base = 'circuits/private-terms/plonk/'
const build = 'target/private-terms/'
const ptau = build + 'phase1-14.ptau'
const zkey = build + 'plonk.zkey'
const url = 'https://circom.info/powersOfTau28_hez_final_14.ptau'
const blake2b512 = 'eeefbcf7c3803b523c94112023c7ff89558f9b8e0cf5d6cdcba3ade60f168af4a181c9c21774b94fbae6c90411995f7d854d02ebd93fb66043dbb06f17a831c1'
const write = process.argv.includes('--write')
function pin(name, data) {
  if (write) writeFileSync(base + name, data)
  assert.equal(sha(read(base + name)), sha(data), name + ' drift')
}
const json = (x) => JSON.stringify(x, null, 2) + '\n'
try {
  if (!existsSync(ptau)) {
    const response = await fetch(url, {signal: AbortSignal.timeout(180000)})
    if (!response.ok) throw Error('Powers of Tau download failed')
    writeFileSync(ptau, new Uint8Array(await response.arrayBuffer()))
  }
  assert.equal(createHash('blake2b512').update(read(ptau)).digest('hex'), blake2b512)
  assert.equal(await powersOfTau.verify(ptau), true)
  const r1cs = build + 'compliance.r1cs'
  const wasm = read(build + 'compliance_js/compliance.wasm')
  assert.equal(sha(read(r1cs)), circuit.r1cs)
  assert.equal(sha(wasm), circuit.wasm)
  assert.equal(await plonk.setup(r1cs, ptau, zkey), undefined)
  const vk = await zKey.exportVerificationKey(zkey)
  assert.deepEqual([vk.protocol, vk.curve, vk.power, vk.nPublic], ['plonk', 'bn128', 14, 9])
  const curve = await curves.getCurveFromName(vk.curve)
  const g2 = (p) => p.slice(0, 2).flatMap(([a,b]) => [b,a])
  const roots = Array.from({length: 8}, (_,i) => BigInt(vk.w) ** BigInt(i+1) % curve.r)
  const key = Buffer.concat([
    ...['Qm','Ql','Qr','Qo','Qc','S1','S2','S3'].flatMap(k => vk[k].slice(0, 2)),
    ...g2(vk.X_2), ...g2(curve.G2.toObject(curve.G2.one)), vk.k1, vk.k2, ...roots,
  ].map(n => Buffer.from(BigInt(n).toString(16).padStart(64,'0'),'hex')))
  assert.equal(key.length, 1088)
  const parameters = read(zkey)
  const manifest = { ...circuit, scheme: 'plonk-bn254', power: vk.power, url, blake2b512,
    provingParametersSha256: sha(parameters), vkHash: sha(key) }
  pin('vk.bin', key)
  pin('vk.json', json(vk))
  pin('manifest.json', json(manifest))
  pin('compliance.zkey', parameters)
  const {wire, proof, publicSignals} = await provePlonk(input, wasm, parameters, manifest.vkHash)
  assert.equal(await plonk.verify(vk, publicSignals, proof), true)
  assert.equal(await plonk.verify(vk, ['0', ...publicSignals.slice(1)], proof), false)
  if (write) writeFileSync(base + 'sample.zkpf', wire)
  assert.deepEqual(read(base + 'sample.zkpf').subarray(0,452), Buffer.from(wire.slice(0,452)))
  writeFileSync(build + 'fresh.zkpf', wire)
  console.log('Verified public transcript, regenerated PLONK pins and tested fresh proof', manifest.vkHash)
} finally {
  await globalThis.curve_bn128?.terminate()
}
