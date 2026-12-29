import assert from 'node:assert/strict'
import { createPublicKey, hash, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { bls12_381 } from '@noble/curves/bls12-381.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { powersOfTau } from 'snarkjs'
import { sha } from '../derive.mjs'

export const base = 'circuits/private-terms/'
export const r1cs = 'target/private-terms/compliance.r1cs'
export const ptau = 'target/private-terms/phase1.ptau'
export const demo = JSON.parse(readFileSync(base + 'vk-manifest.json'))
export const encode = data => JSON.stringify(data, null, 2) + '\n'
export const save = (path, data) => writeFileSync(path, data, { flag: 'wx' })
export const json = path => {
  const bytes = readFileSync(path, 'utf8')
  const value = JSON.parse(bytes)
  assert(bytes === encode(value), 'Expected canonical JSON in ' + path)
  return value
}
const phase1 = {
  source: 'https://circom.info/powersOfTau28_hez_final_13.ptau',
  blake2b512: '58efc8bf2834d04768a3d7ffcd8e1e23d461561729beaac4e3e7a47829a1c9066d5320241e124a1a8e8aa6c75be0ba66f65bc8239a0542ed38e11276f6fdb4d9',
}
export async function download() {
  const response = await fetch(phase1.source, { signal: AbortSignal.timeout(90000) })
  assert(response.ok, 'Phase 1 download failed')
  const data = Buffer.from(await response.arrayBuffer())
  assert.equal(hash('blake2b512', data), phase1.blake2b512)
  save(ptau, data)
}
export async function verifyPhase1() {
  assert.equal(hash('blake2b512', readFileSync(ptau)), phase1.blake2b512, 'Phase 1 digest')
  assert.equal(await powersOfTau.verify(ptau), true, 'Invalid Powers of Tau transcript')
}

// League of Entropy quicknet. Verify the BLS signature, never trust relay randomness.
const quicknet = {
  chain: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  publicKey: '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  genesis: 1692803367, period: 3, iterationsExp: 16,
}
export function beaconSeed(round, signature) {
  assert.match(signature, /^[0-9a-f]{96}$/)
  const number = Buffer.alloc(8)
  number.writeBigUInt64BE(BigInt(round))
  const bls = bls12_381.shortSignatures
  const message = bls.hash(hash('sha256', number, 'buffer'))
  const bytes = Buffer.from(signature, 'hex')
  assert(bls.verify(bytes, message, Buffer.from(quicknet.publicKey, 'hex')), 'Invalid quicknet beacon')
  return sha(bytes)
}
export function beforeBeacon(plan) {
  const deadline = quicknet.genesis + (plan.round - 1) * quicknet.period
  assert(Date.now() < deadline * 1000, 'Beacon already public. Restart with a future round.')
}
export function planFor({ participants, reviewers, round, auditSha256 }, purpose = 'release') {
  assert(['release', 'rehearsal'].includes(purpose))
  assert(Number.isSafeInteger(round) && round > 0)
  assert(Array.isArray(participants) && participants.length >= (purpose === 'release' ? 10 : 2) &&
    participants.length <= 64, 'Invalid participant count')
  assert(Array.isArray(reviewers) && reviewers.length === 2, 'Two reviewers required')
  const keys = [...participants, ...reviewers]
  assert.equal(new Set(keys).size, keys.length, 'Duplicate signer')
  for (const key of keys) {
    assert.match(key, /^[0-9a-f]{64}$/)
    const point = ed25519.Point.fromHex(key)
    assert(!point.isSmallOrder() && point.isTorsionFree(), 'Invalid signer')
  }
  if (purpose === 'release') assert.match(auditSha256, /^(?!0{64})[0-9a-f]{64}$/)
  else assert.equal(auditSha256, null)
  assert.equal(sha(readFileSync(r1cs)), demo.r1cs, 'Circuit drift')
  assert.equal(sha(readFileSync('target/private-terms/compliance_js/compliance.wasm')), demo.wasm)
  const tools = Object.fromEntries(['circom2', 'circomlib', 'snarkjs', '@noble/curves'].map(name =>
    [name, JSON.parse(readFileSync('node_modules/' + name + '/package.json')).version]))
  return {
    protocol: 'stemproof/groth16-ceremony/1', purpose, phase1, tools,
    r1cs: demo.r1cs, wasm: demo.wasm, publicSignals: demo.publicSignals,
    auditSha256, participants, reviewers, quicknet, round,
  }
}

export function publicId(privateKey) {
  const key = createPublicKey(privateKey)
  assert.equal(key.asymmetricKeyType, 'ed25519')
  return Buffer.from(key.export({ format: 'jwk' }).x, 'base64url').toString('hex')
}
const message = (role, value) => Buffer.from('stemproof/mpc/1/' + role + '\n' + encode(value))
export function attest(role, value, key) {
  return sign(null, message(role, value), key).toString('hex')
}
export function checkSignature(role, value, signer, signature) {
  assert.match(signature, /^[0-9a-f]{128}$/)
  const key = createPublicKey({ format: 'jwk', key: {
    kty: 'OKP', crv: 'Ed25519', x: Buffer.from(signer, 'hex').toString('base64url'),
  } })
  assert(verify(null, message(role, value), key, Buffer.from(signature, 'hex')), 'Invalid ' + role + ' signature')
}
