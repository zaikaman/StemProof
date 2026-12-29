import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { exerciseGovernance } from './governance.mjs'
import { beaconSeed, beforeBeacon, encode, json, planFor, publicId, verifyPhase1 } from './plan.mjs'
import { approve, contribute, finalize, initialize, verifyRelease } from './transcript.mjs'

// A previously published League of Entropy round for repeatable verification.
// https://api.drand.sh/v2/beacons/quicknet/rounds/1000000
const round = 1000000
const signature = '83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72'
const keys = Array.from({ length: 4 }, () => generateKeyPairSync('ed25519').privateKey)
const plan = planFor({
  participants: keys.slice(0, 2).map(publicId), reviewers: keys.slice(2).map(publicId),
  round, auditSha256: null,
}, 'rehearsal')

async function run(dir) {
  assert.throws(() => planFor(plan), /participant count/)
  assert.throws(() => planFor({ ...plan, reviewers: plan.participants }, 'rehearsal'), /Duplicate/)
  assert.throws(() => beforeBeacon(plan), /already public/)
  assert.throws(() => beaconSeed(round + 1, signature), /Invalid quicknet/)
  await verifyPhase1()
  await initialize(dir, plan)
  await assert.rejects(contribute(dir, plan, keys[2]), /Unlisted/)
  await assert.rejects(contribute(dir, plan, keys[1]), /ENOENT/)
  await contribute(dir, plan, keys[0])
  await assert.rejects(contribute(dir, plan, keys[0]), /Already/)
  await contribute(dir, plan, keys[1])
  await finalize(dir, plan, signature)
  await assert.rejects(approve(dir, plan, keys[0]), /Unlisted/)
  await approve(dir, plan, keys[2])
  const inspect = () => verifyRelease(dir, plan, 'rehearsal')
  await assert.rejects(inspect(), /ENOENT/)
  await approve(dir, plan, keys[3])
  const pins = await inspect()
  assert.equal(pins.length, 64)
  await exerciseGovernance(dir, pins)
  await assert.rejects(verifyRelease(dir, plan), /participant count/)
  for (const name of ['1.json', 'approval-1.json', 'vk.bin', 'compliance.zkey']) {
    const file = join(dir, name)
    const saved = readFileSync(file)
    if (name.endsWith('.json')) {
      const data = json(file)
      data.signature = '0'.repeat(128)
      writeFileSync(file, encode(data))
    } else {
      const changed = Buffer.from(saved)
      changed[0] ^= 1
      writeFileSync(file, changed)
    }
    await assert.rejects(inspect(), /signature|drift|mismatch/)
    writeFileSync(file, saved)
  }
  console.log('Single-host rehearsal and tamper checks passed. No release authorized.')
}

const dir = mkdtempSync('target/private-terms/rehearsal-')
try {
  await run(dir)
} finally {
  rmSync(dir, { recursive: true, force: true })
  await globalThis.curve_bn128?.terminate()
}
