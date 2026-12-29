import assert from 'node:assert/strict'
import { createPrivateKey } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { sha } from '../derive.mjs'
import { exerciseGovernance } from './governance.mjs'
import {
  base, beforeBeacon, download, encode, json, planFor, ptau, publicId, save, verifyPhase1,
} from './plan.mjs'
import { approve, contribute, finalize, initialize, verifyRelease } from './transcript.mjs'

const [command, arg, extra] = process.argv.slice(2)
const anchor = base + 'ceremony-plan.json'
const approved = base + 'approved.bin'
const work = 'target/private-terms/ceremony'
const published = base + 'release'
const pending = Buffer.from('pending\n')

function signingKey() {
  const file = realpathSync(arg)
  const path = relative(realpathSync('.'), file)
  assert(path.startsWith('..' + sep) || path === file, 'Store signing keys outside the repository')
  return createPrivateKey(readFileSync(file))
}

async function run() {
  assert(!extra, 'Unexpected arguments')
  if (command === 'public') return publicId(signingKey())
  if (command === 'fetch') {
    if (!existsSync(ptau)) await download()
    await verifyPhase1()
    return 'Verified pinned Phase 1 transcript'
  }
  if (command === 'plan') {
    const plan = planFor(JSON.parse(readFileSync(arg)))
    beforeBeacon(plan)
    save(anchor, encode(plan))
    return 'Publish the plan before initialization. SHA-256 ' + sha(encode(plan))
  }
  const pin = readFileSync(approved)
  const plan = existsSync(anchor) ? json(anchor) : null
  if (existsSync(anchor)) assert.deepEqual(plan, planFor(plan), 'Plan drift')
  if (command === 'ci' && !existsSync(published)) {
    assert(pin.equals(pending), 'Approval without a release')
    return 'MPC release pending. Settlement disabled in the upgrade.'
  }
  assert(plan, 'Missing preannounced ceremony plan')
  await verifyPhase1()
  const dir = ['ci', 'verify'].includes(command) ? published : work
  if (command === 'init') {
    mkdirSync(dir)
    await initialize(dir, plan)
    return 'Initial zkey ready'
  }
  if (command === 'contribute') return contribute(dir, plan, signingKey())
  if (command === 'finalize') {
    const { round, signature } = JSON.parse(readFileSync(arg))
    assert.equal(round, plan.round, 'Wrong quicknet round')
    return finalize(dir, plan, signature)
  }
  if (command === 'approve') return approve(dir, plan, signingKey())
  assert(['seal', 'ci', 'verify'].includes(command), 'Unknown ceremony command')
  const verified = await verifyRelease(dir, plan)
  if (command === 'seal') {
    save(join('target/private-terms', 'approved.bin'), verified)
    return 'Verified candidate. Review and publish the transcript and approval together.'
  }
  assert(pin.equals(verified), 'Contract approval differs from signed release')
  await exerciseGovernance(dir, verified)
  return 'Verified signed MPC release ' + verified.toString('hex')
}

try {
  const result = await run()
  if (result) console.log(result)
} finally {
  await globalThis.curve_bn128?.terminate()
}
