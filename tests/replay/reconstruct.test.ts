import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { initSync, review } from '@stemproof/generated/stemproof.js'

test('offline recovery writes only a verified proof and refuses substituted historical evidence', () => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const read = (path: string) => readFileSync('fixtures/' + path)
  const policy = read('trust/policy.json')
  const { purchase, privateTerms } = JSON.parse(review(read('masters/a.wav'), undefined, read('briefs/a.json'),
    policy, read('trust/validators.toml'))).manifest
  const { hash, fee, status, ...capture } = JSON.parse(read('receipts/a/capture.json').toString())
  expect(status).toBe('SUCCESS')
  const temp = mkdtempSync(join(tmpdir(), 'stemproof-recover-'))
  try {
    const journal = join(temp, 'journal.json')
    const archive = join(temp, 'archive.json')
    const out = join(temp, 'proof.json')
    writeFileSync(journal, JSON.stringify({
      schema: 'stemproof/recovery/1', profile: JSON.parse(policy.toString()).epoch, purchase, privateTerms,
      attempts: [{ ...capture, txHash: hash, stage: 'confirmed', feeStroops: fee,
        sequence: '26841118943477763', minTime: '0', maxTime: '1797271853' }],
    }))
    const execute = (slot: string) => {
      const proof = JSON.parse(read('receipts/' + slot + '/proof.json').toString())
      writeFileSync(archive, JSON.stringify({ ...proof, claims: [{ kind: 'transaction', tx_hash: hash }] }))
      return spawnSync(process.execPath, ['scripts/recover-receipt.ts', journal, hash, archive,
        'fixtures/trust/policy.json', 'fixtures/trust/validators.toml', out], { encoding: 'utf8' })
    }
    expect(execute('b').status).toBe(1)
    expect(() => readFileSync(out)).toThrow()
    const result = execute('a')
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(JSON.parse(read('receipts/a/proof.json').toString()))
    expect(execute('a').status).toBe(1)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}, 30_000)
