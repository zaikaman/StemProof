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
    ['README hash', 'README.md', (s) => s.replace('9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62', '11e9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62')],
    ['README ledger', 'README.md', (s) => s.replace('Ledger 6536660', 'Ledger 6536661')],
    ['README payout', 'README.md', (s) => s.replace('totaling 9 Testnet XLM', 'totaling 10 Testnet XLM')],
    ['README PCM digest', 'README.md', (s) => s.replace('1016e33b6f8bbb11a3b5eea8d326d5e1ec859e564aa65804f1415a08358b5ed5', '2016e33b6f8bbb11a3b5eea8d326d5e1ec859e564aa65804f1415a08358b5ed5')],
    ['README CI workflow', 'README.md', (s) => s.replace('actions/workflows/verify.yml', 'actions/workflows/missing.yml')],
    ['DORAHACKS hash prefix', 'DORAHACKS.md', (s) => s.replace('9de9342233ec…', 'deadbeef0000…')],
    ['DORAHACKS payout', 'DORAHACKS.md', (s) => s.replace('**2 + 3 + 4 Testnet XLM**', '**2 + 3 + 5 Testnet XLM**')],
    ['DORAHACKS inline snippet', 'DORAHACKS.md', (s) => s.replace("2.0000000 GDDIOI", "9.0000000 GDDIOI")],
    ['DORAHACKS CI label', 'DORAHACKS.md', (s) => s.replace('[Attest Contracts]', '[Wrong Workflow]')],
    ['transactions fee', 'docs/release/transactions.md', (s) => s.replace('| 82260 |', '| 82261 |')],
    ['spring-trace fee', 'docs/release/spring-trace.md', (s) => s.replace('82,260 stroops', '82,261 stroops')],
    ['deployments WASM hash', 'docs/release/deployments.md', (s) => s.replace('4ed0eae9c2c5218d32287354d61974fdc10f5713d22a454ab0ee90b7573a0ad4', '5ed0eae9c2c5218d32287354d61974fdc10f5713d22a454ab0ee90b7573a0ad4')],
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
