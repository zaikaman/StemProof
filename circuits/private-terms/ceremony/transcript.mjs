import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { groth16, zKey } from 'snarkjs'
import { derive, sha } from '../derive.mjs'
import { inputs } from '../prove.ts'
import {
  attest, base, beaconSeed, beforeBeacon, checkSignature, demo, encode, json,
  planFor, ptau, publicId, r1cs, save,
} from './plan.mjs'

const digest = file => sha(readFileSync(file))
const hex = bytes => Buffer.from(bytes).toString('hex')
const step = (dir, n) => join(dir, n + '.zkey')
const record = (dir, n) => join(dir, n + '.json')
const approval = (dir, n) => join(dir, 'approval-' + n + '.json')

// snarkjs exposes the verified contribution hashes through its logger in 0.8.1.
// Require the exact order, type, name and hash for every entry, including the beacon.
async function verifyChain(file, records, beacon) {
  const actual = []
  const logger = {
    debug() {}, error: console.error, warn: console.warn,
    info(line) {
      if (line.startsWith('contribution #') || line.startsWith('Beacon ')) {
        actual.push(line.replace(/\s/g, ''))
      }
    },
  }
  assert.equal(await zKey.verifyFromR1cs(r1cs, ptau, file, logger), true, 'Invalid Phase 2 transcript')
  const expected = records.map(({ signer, contribution }, i) =>
    'contribution#' + (i + 1) + signer + ':' + contribution).reverse()
  if (beacon) expected.unshift(
    'contribution#' + (records.length + 1) + 'quicknet:' + beacon.contribution,
    'Beacongenerator:' + beacon.seed, 'BeaconiterationsExp:' + beacon.iterationsExp,
  )
  assert.deepEqual(actual, expected, 'Transcript differs from signed contributions')
}

// Regenerate the zero-contribution key and final beacon independently.
// Only publish completed outputs and never overwrite a previous handoff.
async function generated(file, create, publish) {
  const temp = mkdtempSync('target/private-terms/mpc-')
  try {
    const path = join(temp, 'output.zkey')
    const result = await create(path)
    assert.equal(result.length, 64, 'snarkjs generation failed')
    if (publish) save(file, readFileSync(path))
    else assert.equal(digest(file), digest(path), 'Derived zkey mismatch')
    return hex(result)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export async function initialize(dir, plan) {
  if (plan.purpose === 'release') beforeBeacon(plan)
  await generated(step(dir, 0), path => zKey.newZKey(r1cs, ptau, path), true)
}

async function history(dir, plan, count) {
  await generated(step(dir, 0), path => zKey.newZKey(r1cs, ptau, path), false)
  const records = []
  for (let n = 1; n <= count; n++) {
    const signed = json(record(dir, n))
    const { contribution, signature } = signed
    assert.match(contribution, /^[0-9a-f]{128}$/)
    const row = {
      plan: sha(encode(plan)), index: n, signer: plan.participants[n - 1],
      input: digest(step(dir, n - 1)), output: digest(step(dir, n)), contribution,
    }
    assert.deepEqual(signed, { ...row, signature })
    checkSignature('contribution', row, row.signer, signature)
    records.push({ ...row, signature })
    await verifyChain(step(dir, n), records)
  }
  return records
}

export async function contribute(dir, plan, key) {
  const signer = publicId(key)
  const n = plan.participants.indexOf(signer) + 1
  assert(n > 0, 'Unlisted contributor')
  assert(!existsSync(step(dir, n)) && !existsSync(record(dir, n)), 'Already contributed')
  const prior = await history(dir, plan, n - 1)
  if (plan.purpose === 'release') beforeBeacon(plan)
  const input = digest(step(dir, n - 1))
  const contribution = await generated(step(dir, n), path =>
    zKey.contribute(step(dir, n - 1), path, signer, randomBytes(64).toString('hex')), true)
  const row = {
    plan: sha(encode(plan)), index: n, signer, input, output: digest(step(dir, n)), contribution,
  }
  await verifyChain(step(dir, n), [...prior, row])
  if (plan.purpose === 'release') beforeBeacon(plan)
  save(record(dir, n), encode({ ...row, signature: attest('contribution', row, key) }))
  console.log('Verified contribution', n, contribution)
}

async function release(dir, plan, publish, signature) {
  const seed = beaconSeed(plan.round, signature)
  const records = await history(dir, plan, plan.participants.length)
  const final = join(dir, 'compliance.zkey')
  const { iterationsExp } = plan.quicknet
  const contribution = await generated(final, path => zKey.beacon(
    step(dir, records.length), path, 'quicknet', seed, iterationsExp,
  ), publish)
  const beacon = { signature, seed, iterationsExp, contribution }
  await verifyChain(final, records, beacon)
  const { manifest, key, vk, wasm } = await derive(final)
  assert.equal(key.length, 1088)
  assert.notEqual(manifest.vkHash, demo.vkHash, 'Demo key forbidden')
  const data = { ...manifest, plan, records, beacon }
  const files = {
    'vk-manifest.json': encode(data), 'vk.bin': key, 'vk.json': encode(vk),
  }
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(dir, name)
    if (publish) save(path, bytes)
    else assert(readFileSync(path).equals(Buffer.from(bytes)), 'Release drift in ' + name)
  }
  const sample = JSON.parse(readFileSync(base + 'tests/input.json'))
  const { proof, publicSignals } = await groth16.fullProve(
    await inputs(sample), wasm, final, undefined, {}, { singleThread: true })
  assert.equal(await groth16.verify(vk, publicSignals, proof), true, 'Release proof failed')
  return { vkHash: manifest.vkHash, manifest: sha(encode(data)) }
}

export async function finalize(dir, plan, signature) {
  return release(dir, plan, true, signature)
}
async function inspect(dir, plan) {
  return release(dir, plan, false, json(join(dir, 'vk-manifest.json')).beacon.signature)
}
export async function approve(dir, plan, key) {
  const index = plan.reviewers.indexOf(publicId(key))
  assert(index >= 0, 'Unlisted reviewer')
  const pins = await inspect(dir, plan)
  save(approval(dir, index), encode({ ...pins, signature: attest('approval', pins, key) }))
  return pins
}
export async function verifyRelease(dir, plan, purpose = 'release') {
  assert.deepEqual(plan, planFor(plan, purpose), 'Wrong ceremony purpose or plan drift')
  if (purpose === 'release') {
    const expected = ['0.zkey', 'compliance.zkey', 'vk.bin', 'vk.json', 'vk-manifest.json',
      'approval-0.json', 'approval-1.json',
      ...plan.participants.flatMap((_, i) => [(i + 1) + '.zkey', (i + 1) + '.json'])]
    const entries = readdirSync(dir, { withFileTypes: true })
    assert(entries.every(entry => entry.isFile()), 'Only regular public artifacts are allowed')
    assert.deepEqual(entries.map(entry => entry.name).sort(), expected.sort(), 'Incorrect release contents')
  }
  const pins = await inspect(dir, plan)
  for (const [i, signer] of plan.reviewers.entries()) {
    const { signature, ...claimed } = json(approval(dir, i))
    assert.deepEqual(claimed, pins)
    checkSignature('approval', pins, signer, signature)
  }
  return Buffer.from(pins.vkHash + pins.manifest, 'hex')
}
