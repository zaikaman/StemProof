import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const TX_MAX_SIZE_BYTES = 132_096
const TEST_HOST_CPU_LIMIT = 100_000_000
const MEMORY_LIMIT_BYTES = 40 * 1024 * 1024
const DISK_READ_BYTES_LIMIT = 200 * 1024

const log = execFileSync('cargo', ['test', '--offline', '-p', 'stemproof-checkout',
  '-p', 'stemproof-arrangement-checkout', 'test_generated::checkout_resources', '--', '--nocapture'], { encoding: 'utf8' })
const samples = [...log.matchAll(/^STEMPROOF_COST (.+)$/gm)].map(m => JSON.parse(m[1]))
assert.deepEqual(samples.map(r => r.licenses).sort((a, b) => a - b), [1, 2, 3, 4, 8, 16])

const pqLog = execFileSync('cargo', ['test', '--offline', '-p', 'stemproof-arrangement-checkout',
  'test_pq::hybrid_checkout_resources', '--', '--nocapture'], { encoding: 'utf8' })
const pqSamples = [...pqLog.matchAll(/^STEMPROOF_PQ_COST (.+)$/gm)].map(m => JSON.parse(m[1]))

for (const mode of ['registry', 'inline']) {
  const rows = pqSamples.filter(r => r.mode === mode)
  assert.deepEqual(rows.map(r => r.licenses).sort((a, b) => a - b), [1, 2, 3, 4, 8, 16], `missing PQ cost rows for ${mode}`)
  for (const row of rows) {
    const budget = mode === 'registry' ? 65_000 : 90_000
    assert(row.estimatedTxBytes <= budget, `${mode}/${row.licenses} exceeds ${budget} byte rehearsal budget`)
    assert(row.estimatedTxBytes <= TX_MAX_SIZE_BYTES, `${mode}/${row.licenses} tx size ${row.estimatedTxBytes} > ${TX_MAX_SIZE_BYTES}`)
    assert(row.instructions <= TEST_HOST_CPU_LIMIT, `${mode}/${row.licenses} cpu ${row.instructions} > ${TEST_HOST_CPU_LIMIT}`)
    assert(row.memoryBytes <= MEMORY_LIMIT_BYTES, `${mode}/${row.licenses} memory ${row.memoryBytes} > ${MEMORY_LIMIT_BYTES}`)
    assert(row.diskReadBytes <= DISK_READ_BYTES_LIMIT, `${mode}/${row.licenses} diskReadBytes ${row.diskReadBytes} > ${DISK_READ_BYTES_LIMIT}`)
  }
}

const sdk = readFileSync('Cargo.lock', 'utf8').match(/name = "soroban-sdk"\s+version = "([^"]+)"/)[1]
mkdirSync('dist/quality', { recursive: true })
writeFileSync('dist/quality/checkout-costs.json', JSON.stringify({
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  sdk,
  method: 'Native Soroban test host, test asset and simulated authorization. Checkout invocation only. No network fees.',
  limits: {
    txMaxSizeBytes: TX_MAX_SIZE_BYTES,
    testHostCpuLimit: TEST_HOST_CPU_LIMIT,
    memoryLimitBytes: MEMORY_LIMIT_BYTES,
    diskReadBytesLimit: DISK_READ_BYTES_LIMIT,
  },
  samples,
  pqSamples,
}, null, 2) + '\n')
