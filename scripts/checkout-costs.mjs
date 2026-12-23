import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const log = execFileSync('cargo', ['test','--locked','--offline','-p','stemproof-checkout',
  '-p','stemproof-arrangement-checkout','test_generated::checkout_resources','--','--nocapture'], { encoding:'utf8' })
const samples = [...log.matchAll(/^STEMPROOF_COST (.+)$/gm)].map(m => JSON.parse(m[1]))
assert.deepEqual(samples.map(r => r.licenses).sort((a,b) => a-b), [1,2,3,4,8,16])
const sdk = readFileSync('Cargo.lock','utf8').match(/name = "soroban-sdk"\s+version = "([^"]+)"/)[1]
mkdirSync('dist/quality', { recursive:true })
writeFileSync('dist/quality/checkout-costs.json', JSON.stringify({
  commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), sdk,
  method:'Native Soroban test host, test asset and simulated authorization. Checkout invocation only. No network fees.',
  samples,
}, null, 2) + '\n')
