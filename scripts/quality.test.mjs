import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit, invariants, matrix, requiredPassed } from './quality-evidence.mjs'

test('only an explicit pass satisfies each required check', () => {
  assert.equal(requiredPassed([]), false)
  for (const status of ['failed', 'skipped', 'unavailable', undefined]) {
    const passed = { required: true, status: 'passed' }
    assert.equal(requiredPassed([passed, { required: true, status }]), false)
    assert.equal(requiredPassed([passed, { required: false, status }]), true)
  }
})

test('missing tools produce fresh failure reports and skip the browser', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'stemproof-quality-'))
  try {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'quality.mjs')], {
      cwd, env: { PATH: cwd, LOCALAPPDATA: cwd }, encoding: 'utf8', timeout: 15000,
    })
    assert.equal(result.status, 1, result.stderr)
    const file = name => readFileSync(join(cwd, 'dist/quality', name), 'utf8')
    const { checks, status } = JSON.parse(file('report.json'))
    assert.equal(status, 'failed')
    assert.equal(checks.find(c => c.name === 'Rust formatting').status, 'unavailable')
    assert.equal(checks.find(c => c.name === 'Isolated browser journeys').status, 'skipped')
    assert.deepEqual(JSON.parse(file('build-manifest.json')).artifacts, [])
    assert.match(file('report.md'), /Required checks failed/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('a passing contract cannot mask another contract or a missing test', () => {
  const rows = invariants([
    '     Running unittests src/lib.rs (target/debug/deps/stemproof_checkout-a)',
    'test test::atomic_checkout ... ok',
    '     Running unittests src/lib.rs (target/debug/deps/stemproof_arrangement_checkout-b)',
    'test test::atomic_checkout ... FAILED',
    'test test_atomicity::reused_id_cannot_replace_another_digest ... ignored',
  ].join('\r\n'))
  assert.deepEqual(rows.map(r => r.status), [
    'passed', 'unavailable', 'unavailable', 'unavailable',
    'failed', 'unavailable', 'unavailable', 'skipped',
  ])
})

test('a missing or different SDK finding never counts as parity', () => {
  const assertions = [{ title: 'campaign', status: 'passed' }]
  const expected = { check: 'scope', reason: 'CAMPAIGN_MISMATCH', status: 'fail' }
  const result = { overall: 'fail', findings: [expected] }
  const row = { name: 'campaign', status: 'passed', expected, cli: result, wasm: result, sdk: result }
  assert.equal(matrix(assertions, [row])[0].status, 'passed')
  assert.equal(matrix(assertions, [ { ...row, sdk: { ...result, findings: [] } } ])[0].status, 'failed')
  assert.equal(matrix(assertions, [ { ...row, expected: { ...expected, reason: 'BAD_POLICY' } } ])[0].status, 'failed')
  assert.equal(matrix(assertions, [])[0].status, 'unavailable')
})

test('an audit error is not a clean scan and exceptions are version and time bound', () => {
  assert.throws(() => audit({}, []))
  const data = { metadata: { vulnerabilities: { high: 1 } }, advisories: {
    a: { github_advisory_id: 'id', module_name: 'pkg', findings: [{ version: '1' }] },
  } }
  const review = { module: 'pkg', id: 'id', version: '1', reason: 'test only', expires: '2999-01-01' }
  const result = entry => audit(data, [entry]).findings[0].review
  assert.equal(result(review), review)
  assert.equal(result({ ...review, version: '2' }), null)
  assert.equal(result({ ...review, expires: '2000-01-01' }), null)
  assert.equal(result({ ...review, reason: '' }), null)
})
