import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { advisory, resolved, secrets } from './security.mjs'
import { candidate, artifactPaths, validArtifacts, engineeringChecks, engineeringSummary } from './candidate.mjs'
import { hash } from 'node:crypto'
import { verifiedRun } from './verified-run.mjs'
import { audit, contractLines, securityDecision, invariants, matrix, requiredPassed } from './quality-evidence.mjs'
import { assembleQualityReport } from './quality-assemble.mjs'

test('contract coverage counts every executable miss beside generated XDR declarations', () => {
  const source = '#[contracttype]\r\npub struct Order;\r\nfn pay() {}\r\nfn settle() {}'
  const record = 'DA:1,0\r\nDA:1,0\r\nDA:3,0\r\nDA:4,1\r\n'
  assert.deepEqual(contractLines({ count: 3, covered: 1 }, source, record),
    { count: 2, covered: 1, excludedDeclarations: [1] })
  assert.throws(() => contractLines({ count: 3, covered: 3 }, source, record), /Inconsistent/)
})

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
    'test test_generated::generated_settlement ... FAILED',
    'test test_atomicity::reused_id_cannot_replace_another_digest ... ignored',
  ].join('\r\n'))
  assert.deepEqual(rows.map(r => r.status), [
    'passed', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'unavailable',
    'failed', 'failed', 'unavailable', 'unavailable', 'unavailable', 'skipped',
  ])
  const nextestRows = invariants([
    '        PASS [   0.512s] (  1/12) stemproof-checkout test::atomic_checkout',
    '        FAIL [   0.123s] (  2/12) stemproof-arrangement-checkout test::atomic_checkout',
    '        SKIP [   0.000s] (  3/12) stemproof-arrangement-checkout test_atomicity::reused_id_cannot_replace_another_digest',
  ].join('\n'))
  assert.deepEqual(nextestRows.map(r => r.status), [
    'passed', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'unavailable',
    'failed', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'skipped',
  ])
  const mixedRows = invariants([
    '        PASS [   0.512s] (  1/12) stemproof-checkout test::atomic_checkout',
    '     Running unittests src/lib.rs (target/llvm-cov-target/debug/deps/stemproof_arrangement_checkout-b)',
    'test test::atomic_checkout ... ok',
  ].join('\n'))
  assert.deepEqual(mixedRows.map(r => r.status), [
    'passed', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'unavailable',
    'passed', 'unavailable', 'unavailable', 'unavailable', 'unavailable', 'unavailable',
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
  const data = { metadata: { vulnerabilities: { info:0, low:0, moderate:0, critical:0, high: 1 } }, advisories: {
    a: { severity:'high', github_advisory_id: 'id', module_name: 'pkg', findings: [{ version: '1' }] },
  } }
  const review = { ecosystem:'pnpm', scope:'tests', evidence:'dependency tree', disposition:'inapplicable', module: 'pkg', id: 'id', version: '1', reason: 'test only', expires: '2999-01-01' }
  const result = entry => audit(data, [entry]).findings[0].review
  assert.equal(result(review), review)
  assert.equal(result({ ...review, version: '2' }), null)
  assert.equal(result({ ...review, expires: '2000-01-01' }), null)
  assert.equal(result({ ...review, reason: '' }), null)
  assert.equal(result({ ...review, scope: '' }), null)
  assert.equal(result({ ...review, evidence: '' }), null)
  assert.equal(result({ ...review, disposition: 'affected' }), null)
})

const cleanScan = { time:new Date().toISOString(), mode:'full', secrets:'passed', findings:[],
  cargo:{status:'passed',attempts:1,findings:[]}, pnpm:{status:'passed',attempts:1,findings:[]} }

test('lockfile identity is exact and a redacted scanner finding fails', () => {
  const locks = {pnpm:new Set(['pkg@1.2.10']),cargo:'name = "pkg"\nversion = "1.2.10"'}
  for (const ecosystem of ['cargo','pnpm']) {
    assert.equal(resolved({ecosystem,module:'pkg',version:'1.2.1'},locks),false)
    assert.equal(resolved({ecosystem,module:'pkg',version:'1.2.10'},locks),true)
  }
  assert.equal(secrets('changes',(program,args) => {
    if (program === 'git') return {status:0,stdout:'diff'}
    assert(args.includes('--redact=100'))
    return {status:1}
  }),'failed')
})

test('candidate requires matching clean artifacts and all job conclusions', () => {
  const commit = 'a'.repeat(40)
  const checks = engineeringChecks.map((name, index) =>
    ({ name, required: true, status: 'passed', summary: 'measurement ' + index }))
  const report = {source:{commit,dirty:false},audit:cleanScan,status:'passed',checks}
  const manifest = {...report,artifacts:artifactPaths.map(path => ({path,bytes:1,sha256:hash('sha256','a')}))}
  assert.equal(validArtifacts(manifest.artifacts, () => Buffer.from('a')),true)
  assert.equal(validArtifacts(manifest.artifacts, () => Buffer.from('b')),false)
  assert.equal(validArtifacts(manifest.artifacts.slice(1)),false)
  const rust = {commit,status:'passed'}
  const costs = {commit,samples:[1,2,3,4,8,16].map(licenses => ({
    licenses,instructions:1,memoryBytes:1,payees:Array(licenses).fill(1),writes:1,
  }))}
  const jobs = Object.fromEntries(Object.keys(candidate(commit,{}).outcomes).map(k=>[k,{result:'success'}]))
  const run = () => candidate(commit,jobs,report,rust,manifest,costs,() => Buffer.from('a'))
  assert.equal(candidate(commit,jobs,report,rust,manifest,costs).verified,false)
  for (const changed of artifactPaths) {
    const result = candidate(commit,jobs,report,rust,manifest,costs,path => Buffer.from(path === changed ? 'b' : 'a'))
    assert.equal(result.artifactsMatch,false)
    assert.equal(result.releaseReady,false)
  }
  assert.equal(run().releaseReady,true)
  const summary = engineeringSummary({ ...run(), run: 'run-url' }, checks, 'mutation results')
  assert.ok(summary.includes('[aaaaaaaaaaaa](run-url)'))
  assert.ok(summary.includes('mutation results'))
  for (const check of checks) {
    assert.ok(summary.includes(check.summary))
    check.status = 'skipped'
    assert.equal(run().verified, false)
    check.status = 'passed'
  }
  const read = () => Buffer.from('a')
  assert.equal(candidate('b'.repeat(40),jobs,report,rust,manifest,costs,read).verified,false)
  assert.equal(candidate(commit,jobs,report,rust,manifest,undefined,read).verified,false)
  for (const result of ['failure','skipped','cancelled']) {
    jobs.workspace.result = result
    assert.equal(run().verified,false)
    assert.equal(run().outcomes.workspace,result)
  }
  delete jobs.workspace
  assert.equal(run().outcomes.workspace,'missing')
})

test('manual and automatic deploys require the current verified main revision', () => {
  const sha = 'a'.repeat(40)
  const other = 'b'.repeat(40)
  const repo = 'owner/project'
  const run = {id:42,head_sha:sha,head_branch:'main',head_repository:{full_name:repo},
    status:'completed',conclusion:'success'}
  for (const trigger of [undefined,'42']) {
    assert.equal(verifiedRun(sha,sha,run,repo,trigger),42)
    assert.throws(() => verifiedRun(sha,other,run,repo,trigger))
    for (const change of [{head_sha:other},{conclusion:'failure'},{status:'queued'},{head_branch:'other'}])
      assert.throws(() => verifiedRun(sha,sha,{...run,...change},repo,trigger))
  }
  assert.throws(() => verifiedRun(sha,sha,run,repo,'41'))
})

test('security blocks findings, invalid data, secrets and unavailable release scans', () => {
  let calls = 0
  const cargo = advisory('cargo', () => { calls++; return {status:1,stdout:'',stderr:'ETIMEDOUT'} }, [])
  assert.equal(calls,3)
  const partial = {...cleanScan,cargo}
  assert.equal(securityDecision(partial).status,'unavailable')
  assert.equal(securityDecision(partial,true).status,'failed')
  assert.equal(securityDecision({...partial,findings:[{review:null}]}).status,'failed')
  assert.equal(securityDecision({...cleanScan,secrets:'failed'}).status,'failed')
  assert.equal(securityDecision(cleanScan,true).status,'passed')
  assert.equal(advisory('cargo',()=>({status:0,stdout:'{}',stderr:''}),[]).status,'failed')
  assert.equal(advisory('pnpm',()=>({status:null}),[]).status,'failed')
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
      tools: { node: 'v24' }, audit: cleanScan,
      checks: [
        pass('Source identity'), pass('Tool versions'), pass('Quality report tests'),
        pass('TypeScript lint'), pass('Dependency and secret scans'),
        pass('Production build and SDK replay'), pass('Compiled arrangement contracts'), pass('Build integrity'),
        pass('Independent rebuild'), pass('Root type checking'), pass('Workspace type checking'),
        pass('CLI, WASM and SDK parity'), pass('Offline verification benchmark'),
      ],
    }))
    writeFileSync(join(cwd, 'dist/quality/rust-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z',
      finished: '2026-12-22T00:01:00.000Z',
      tools: { 'cargo llvm-cov': '0.9.4' },
      checks: [
        pass('Tool versions'), pass('Rust formatting'), pass('Clippy'),
        pass('Rust tests'), pass('Rust coverage'), pass('Contract invariants'), pass('Checkout host estimates'),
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
    assert.equal(complete.checks.length, 23)
    assert.equal(complete.checks.find(c => c.name === 'WASM export coverage').summary, '3/3 public exports called (100.00%)')
    const summary = JSON.parse(readFileSync(join(cwd, 'dist/quality/coverage/wasm-coverage-summary.json'), 'utf8'))
    assert.deepEqual(summary.uncovered, [])
    assert.equal(complete.checks.find(c => c.name === 'Vitest').summary, '30/30 tests passed')
    assert.equal(complete.checks.find(c => c.name === 'Isolated browser journeys').summary, '60 expected, 0 unexpected, 0 skipped, 0 flaky')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('split CI assembly verifies security and opposite-autocrlf independent rebuilds', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'stemproof-split-assemble-'))
  try {
    mkdirSync(join(cwd, 'dist/quality/coverage'), { recursive: true })
    mkdirSync(join(cwd, 'target/vitest-shards'), { recursive: true })
    mkdirSync(join(cwd, 'target/playwright-shards'), { recursive: true })
    mkdirSync(join(cwd, 'coverage/unit'), { recursive: true })
    const commit = 'a'.repeat(40)
    const pass = (name, required = true) => ({ name, required, status: 'passed', ms: 10, summary: 'ok' })
    const artifacts = artifactPaths.map((path, i) => ({ path, bytes: i + 1, sha256: hash('sha256', path) }))
    writeFileSync(join(cwd, 'dist/quality/build-manifest.json'), JSON.stringify({
      source: { commit, dirty: false, autocrlf: 'true' }, artifacts, status: 'passed', tools: {},
    }))
    writeFileSync(join(cwd, 'dist/quality/windows-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z', finished: '2026-12-22T00:01:00.000Z',
      source: { commit, dirty: false, autocrlf: 'true' }, tools: { node: 'v24' },
      checks: [
        pass('Source identity'), pass('Tool versions'), pass('Quality report tests'),
        pass('TypeScript lint'), pass('Production build and SDK replay'),
        pass('Compiled arrangement contracts'), pass('Build integrity'),
        pass('Root type checking'), pass('Workspace type checking'),
        pass('CLI, WASM and SDK parity'), pass('Offline verification benchmark'),
      ],
    }))
    writeFileSync(join(cwd, 'dist/quality/security-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z', finished: '2026-12-22T00:00:20.000Z',
      audit: cleanScan, checks: [pass('Dependency and secret scans')],
    }))
    writeFileSync(join(cwd, 'dist/quality/rust-partial.json'), JSON.stringify({
      started: '2026-12-22T00:00:00.000Z', finished: '2026-12-22T00:01:00.000Z',
      tools: { 'cargo llvm-cov': '0.9.4' },
      checks: [
        pass('Tool versions'), pass('Rust formatting'), pass('Clippy'),
        pass('Rust tests'), pass('Rust coverage'), pass('Contract invariants'), pass('Checkout host estimates'),
      ],
    }))
    writeFileSync(join(cwd, 'coverage/unit/coverage-summary.json'), JSON.stringify({
      total: { lines: { pct: 95 }, branches: { pct: 88 }, functions: { pct: 96 }, statements: { pct: 94 } },
    }))
    const wasmShard = { sha256: 'a'.repeat(64), covered: ['review'], uncovered: [] }
    for (const p of ['signing', 'service', 'replay']) {
      writeFileSync(join(cwd, 'target/vitest-shards', `vitest-${p}.json`), JSON.stringify({
        numPassedTests: 1, numTotalTests: 1, testResults: [],
      }))
      writeFileSync(join(cwd, 'target/vitest-shards', `vitest-wasm-${p}.json`), JSON.stringify(wasmShard))
    }
    for (const s of [1, 2, 3, 4, 5, 6]) {
      writeFileSync(join(cwd, 'target/playwright-shards', `playwright-${s}.json`), JSON.stringify({
        stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 0, duration: 10 },
      }))
    }
    const isContract = p => p.endsWith('checkout.wasm')
    const isCli = p => p === 'dist/stemproof.exe'
    const writeRepro = (overrides = {}) => {
      writeFileSync(join(cwd, 'dist/quality/reproduce-cli-partial.json'), JSON.stringify({
        commit, dirty: false, autocrlf: 'false', status: 'passed', ms: 40,
        artifacts: artifacts.filter(a => isCli(a.path)), ...overrides.cli,
      }))
      writeFileSync(join(cwd, 'dist/quality/reproduce-wasm-web-partial.json'), JSON.stringify({
        commit, dirty: false, autocrlf: 'false', status: 'passed', ms: 60,
        artifacts: artifacts.filter(a => !isContract(a.path) && !isCli(a.path)), ...overrides.web,
      }))
      writeFileSync(join(cwd, 'dist/quality/reproduce-contracts-partial.json'), JSON.stringify({
        commit, dirty: false, autocrlf: 'false', status: 'passed', ms: 80,
        artifacts: artifacts.filter(a => isContract(a.path)), ...overrides.contracts,
      }))
    }
    writeRepro()
    const ok = assembleQualityReport(cwd)
    assert.equal(ok.status, 'passed')
    assert.equal(ok.checks.find(c => c.name === 'Independent rebuild').status, 'passed')

    // Reject matching autocrlf, dirty checkout, and altered artifact hash.
    writeRepro({ cli: { autocrlf: 'true' } })
    assert.equal(assembleQualityReport(cwd).checks.find(c => c.name === 'Independent rebuild').status, 'failed')
    writeRepro({ web: { autocrlf: 'true' } })
    assert.equal(assembleQualityReport(cwd).checks.find(c => c.name === 'Independent rebuild').status, 'failed')
    writeRepro({ contracts: { dirty: true } })
    assert.equal(assembleQualityReport(cwd).checks.find(c => c.name === 'Independent rebuild').status, 'failed')
    const badArtifacts = artifacts.filter(a => isContract(a.path)).map((a, i) => i === 0 ? { ...a, sha256: '0'.repeat(64) } : a)
    writeRepro({ contracts: { artifacts: badArtifacts } })
    assert.equal(assembleQualityReport(cwd).checks.find(c => c.name === 'Independent rebuild').status, 'failed')
    rmSync(join(cwd, 'dist/quality/reproduce-contracts-partial.json'))
    assert.equal(assembleQualityReport(cwd).checks.find(c => c.name === 'Independent rebuild').status, 'failed')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
