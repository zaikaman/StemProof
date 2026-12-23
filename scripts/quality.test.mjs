import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit, invariants, matrix, requiredPassed } from './quality-evidence.mjs'
import { assembleQualityReport } from './quality-assemble.mjs'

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

test('quality assembly merges partial reports and fails on missing shards', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'stemproof-assemble-'))
  try {
    mkdirSync(join(cwd, 'dist/quality/coverage'), { recursive: true })
    mkdirSync(join(cwd, 'target/vitest-shards'), { recursive: true })
    mkdirSync(join(cwd, 'target/playwright-shards'), { recursive: true })
    mkdirSync(join(cwd, 'coverage/unit'), { recursive: true })
    const pass = (name, required = true) => ({ name, required, status: 'passed', ms: 10, summary: 'ok' })
    writeFileSync(join(cwd, 'dist/quality/windows-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z',
      finished: '2026-12-22T00:01:00.000Z',
      tools: { node: 'v24' },
      checks: [
        pass('Source identity'), pass('Tool versions'), pass('Quality report tests'),
        pass('TypeScript lint'), pass('pnpm dependency audit', false),
        pass('Production build and SDK replay'), pass('Build integrity'),
        pass('Root type checking'), pass('Workspace type checking'),
        pass('CLI, WASM and SDK parity'), pass('Offline verification benchmark'),
      ],
    }))
    writeFileSync(join(cwd, 'dist/quality/rust-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z',
      finished: '2026-12-22T00:01:00.000Z',
      tools: { 'cargo llvm-cov': '0.9.4' },
      checks: [
        pass('Tool versions'), pass('Rust formatting'), pass('Clippy'),
        pass('Rust tests'), pass('Rust coverage'), pass('Contract invariants'),
      ],
    }))
    writeFileSync(join(cwd, 'coverage/unit/coverage-summary.json'), JSON.stringify({
      total: { lines: { pct: 95 }, branches: { pct: 88 }, functions: { pct: 96 }, statements: { pct: 94 } },
    }))
    for (const p of ['signing', 'service', 'replay']) {
      writeFileSync(join(cwd, 'target/vitest-shards', `vitest-${p}.json`), JSON.stringify({
        numPassedTests: 10, numTotalTests: 10, testResults: [{ startTime: 0, endTime: 100, assertionResults: [] }],
      }))
    }
    for (const s of [1, 2, 3, 4, 5]) {
      writeFileSync(join(cwd, 'target/playwright-shards', `playwright-${s}.json`), JSON.stringify({
        stats: { expected: 10, unexpected: 0, skipped: 0, flaky: 0, duration: 1000 },
      }))
    }
    const missing = assembleQualityReport(cwd)
    assert.equal(missing.status, 'failed')
    assert.equal(missing.checks.find(c => c.name === 'Isolated browser journeys').status, 'unavailable')
    writeFileSync(join(cwd, 'target/playwright-shards/playwright-6.json'), JSON.stringify({
      stats: { expected: 10, unexpected: 0, skipped: 0, flaky: 0, duration: 1000 },
    }))
    const wasm = project => join(cwd, 'target/vitest-shards', 'vitest-wasm-' + project + '.json')
    const shard = { sha256: 'a'.repeat(64), covered: ['review'], uncovered: ['renderMix', 'sourcePeaks'] }
    for (const project of ['signing', 'service']) writeFileSync(wasm(project), JSON.stringify(shard))
    assert.equal(assembleQualityReport(cwd).status, 'failed')
    writeFileSync(wasm('replay'), JSON.stringify({ ...shard, covered: [], uncovered: ['review', ...shard.uncovered] }))
    assert.equal(assembleQualityReport(cwd).status, 'failed')
    writeFileSync(wasm('replay'), JSON.stringify({ ...shard, sha256: 'b'.repeat(64) }))
    assert.equal(assembleQualityReport(cwd).status, 'failed')
    writeFileSync(wasm('replay'), JSON.stringify({ ...shard, covered: ['renderMix'], uncovered: ['sourcePeaks', 'review'] }))
    const incomplete = assembleQualityReport(cwd)
    assert.equal(incomplete.status, 'failed')
    const coverage = incomplete.checks.find(c => c.name === 'WASM export coverage')
    assert.equal(coverage.status, 'failed')
    assert.match(coverage.summary, /2\/3 public exports called .*sourcePeaks/)
    writeFileSync(wasm('service'), JSON.stringify({ ...shard, covered: ['sourcePeaks'], uncovered: ['renderMix', 'review'] }))
    const complete = assembleQualityReport(cwd)
    assert.equal(complete.status, 'passed')
    assert.equal(complete.checks.length, 20)
    assert.equal(complete.checks.find(c => c.name === 'WASM export coverage').summary, '3/3 public exports called (100.00%)')
    const summary = JSON.parse(readFileSync(join(cwd, 'dist/quality/coverage/wasm-coverage-summary.json'), 'utf8'))
    assert.deepEqual(summary.uncovered, [])
    assert.equal(complete.checks.find(c => c.name === 'Vitest').summary, '30/30 tests passed')
    assert.equal(complete.checks.find(c => c.name === 'Isolated browser journeys').summary, '60 expected, 0 unexpected, 0 skipped, 0 flaky')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
