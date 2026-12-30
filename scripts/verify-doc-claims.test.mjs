import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { verifyDocClaims } from './verify-doc-claims.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..')

function makeTempCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'stemproof-doc-claims-'))
  for (const rel of [
    'README.md',
    'DORAHACKS.md',
    'package.json',
    'demo/SHA256SUMS',
    'docs/release/transactions.md',
    'docs/release/deployments.md',
    'docs/release/spring-trace.md',
    'fixtures/trust/v4-deployment.json',
    'fixtures/trust/v4-policy.json',
    'fixtures/trust/protocol-2026.json',
    'fixtures/receipts/usdc/order.json',
    'fixtures/orbit/index.json',
    'fixtures/orbit/receipts/a/order.json',
    'fixtures/orbit/receipts/b/order.json',
    'fixtures/orbit/masters/a.wav',
    'fixtures/orbit/masters/b.wav',
    'packages/stellar/src/deployment.ts',
    'circuits/private-terms/plonk/vk.bin',
    '.github/workflows',
  ]) {
    cpSync(join(REPO_ROOT, rel), join(dir, rel), { recursive: true })
  }
  return dir
}

test('repository docs match authoritative chain and fixture claims', () => {
  const res = verifyDocClaims(REPO_ROOT)
  assert.equal(res.ok, true, res.errors.join('\n'))
})

test('fails on drifted hash, ledger, fee, payout, PCM digest, and CI claim', () => {
  const cases = [
    ['README hash', 'README.md', (s) => s.replace('00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690', '11dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690')],
    ['README ledger', 'README.md', (s) => s.replace('Ledger 6498893', 'Ledger 6498894')],
    ['README payout', 'README.md', (s) => s.replace('totaling 9 Testnet XLM', 'totaling 10 Testnet XLM')],
    ['README PCM digest', 'README.md', (s) => s.replace('1016e33b6f8bbb11a3b5eea8d326d5e1ec859e564aa65804f1415a08358b5ed5', '2016e33b6f8bbb11a3b5eea8d326d5e1ec859e564aa65804f1415a08358b5ed5')],
    ['README CI workflow', 'README.md', (s) => s.replace('actions/workflows/verify.yml', 'actions/workflows/missing.yml')],
    ['DORAHACKS hash prefix', 'DORAHACKS.md', (s) => s.replace('00dbcf3bd172…', 'deadbeef0000…')],
    ['DORAHACKS payout', 'DORAHACKS.md', (s) => s.replace('**2 + 3 + 4 Testnet XLM**', '**2 + 3 + 5 Testnet XLM**')],
    ['DORAHACKS inline snippet', 'DORAHACKS.md', (s) => s.replace("2.0000000 GDDIOI", "9.0000000 GDDIOI")],
    ['DORAHACKS CI label', 'DORAHACKS.md', (s) => s.replace('[Attest Contracts]', '[Wrong Workflow]')],
    ['transactions fee', 'docs/release/transactions.md', (s) => s.replace('| 72383 |', '| 72384 |')],
    ['spring-trace fee', 'docs/release/spring-trace.md', (s) => s.replace('72,383 stroops', '72,384 stroops')],
    ['deployments WASM hash', 'docs/release/deployments.md', (s) => s.replace('681f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6', '781f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6')],
  ]
  const dir = makeTempCopy()
  try {
    for (const [label, file, fn] of cases) {
      const p = join(dir, file)
      const original = readFileSync(p, 'utf8')
      try {
        writeFileSync(p, fn(original))
        const res = verifyDocClaims(dir)
        assert.equal(res.ok, false, `Expected failure for drift case: ${label}`)
      } finally {
        writeFileSync(p, original)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
