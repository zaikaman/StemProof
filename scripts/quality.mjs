import { spawn, spawnSync } from 'node:child_process'
import { hash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { contractLines, securityDecision, invariants, matrix, requiredPassed } from './quality-evidence.mjs'
import { markdown } from './quality-markdown.mjs'
import { artifactPaths } from './candidate.mjs'
import { wasmCheck, wasmResult, wasmSummary } from './wasm-coverage.mjs'

const rustCi = process.argv.includes('--rust-ci')
const windowsCi = process.argv.includes('--windows-ci')
const skipCosts = process.argv.includes('--skip-costs')
const skipLint = process.argv.includes('--skip-lint')
const excludeArrangement = process.argv.includes('--exclude-arrangement')
const testToolIdx = process.argv.indexOf('--rust-test-tool')
const rustTestTool = testToolIdx >= 0 ? process.argv[testToolIdx + 1] : 'cargo'
if (!['cargo', 'nextest'].includes(rustTestTool)) throw Error('Invalid --rust-test-tool value')
if (rustCi && windowsCi) throw Error('Specify at most one of --rust-ci or --windows-ci')

const output = 'dist/quality'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (name, data) => writeFileSync(join(output, name + '.json'), JSON.stringify(data, null, 2) + '\n')
mkdirSync(output + '/coverage', { recursive: true })
mkdirSync('target', { recursive: true })
const cleanList = rustCi
  ? ['rust-partial.json', 'contract-invariants.json', 'coverage/rust-coverage.json', 'coverage/rust-coverage-summary.json', 'coverage/rust.lcov']
  : windowsCi
    ? ['windows-partial.json', 'build-manifest.json', 'verification-matrix.json']
    : ['report.md', 'report.json', 'verification-matrix.json', 'contract-invariants.json', wasmSummary,
      'build-manifest.json', 'coverage/coverage-summary.json', 'coverage/rust-coverage.json',
      'coverage/rust-coverage-summary.json', 'coverage/rust.lcov']
if (!windowsCi) cleanList.push('checkout-costs.json')
for (const name of cleanList) rmSync(join(output, name), { force: true })
const checks = []
const report = { started: new Date().toISOString(), checks }
const manifest = { tools: { node: process.version }, artifacts: [] }
const tools = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? '', 'StemProof/tools/bin')
  : join(process.env.HOME ?? '', '.local/share/stemproof-tools/bin')
if (tools && existsSync(tools)) process.env.PATH = tools + delimiter + process.env.PATH

// Keep stdout and stderr in order for Cargo's suite headers and test results.
// The raw console log stays local. Only selected evidence goes into the artifact.
function run(command) {
  const [program, ...args] = command.split(' ')
  const pnpm = program === 'pnpm'
  const log = 'target/quality-command.log'
  const fd = openSync(log, 'w')
  let result
  try {
    result = spawnSync(pnpm ? 'pwsh' : program, pnpm ? ['-NoProfile', '-Command', command + '; exit $LASTEXITCODE'] : args,
      { stdio: ['ignore', fd, fd], windowsHide: true })
  } finally {
    closeSync(fd)
  }
  const text = readFileSync(log, 'utf8').trimEnd()
  if (result.error) throw result.error
  return { text, exit: result.status }
}

function runAsync(command, logName) {
  const [program, ...args] = command.split(' ')
  const pnpm = program === 'pnpm'
  mkdirSync('target/quality-logs', { recursive: true })
  const log = join('target/quality-logs', logName + '.log')
  const fd = openSync(log, 'w')
  return new Promise((resolve, reject) => {
    const child = spawn(pnpm ? 'pwsh' : program, pnpm ? ['-NoProfile', '-Command', command + '; exit $LASTEXITCODE'] : args,
      { stdio: ['ignore', fd, fd], windowsHide: true })
    child.on('error', err => {
      closeSync(fd)
      reject(err)
    })
    child.on('close', exit => {
      closeSync(fd)
      resolve({ text: readFileSync(log, 'utf8').trimEnd(), exit })
    })
  })
}

function check(name, action, { required = true, needs } = {}) {
  const row = { name, required, status: 'unavailable' }
  checks.push(row)
  const start = performance.now()
  if (needs && needs.status !== 'passed') {
    row.status = 'skipped'
    row.summary = 'Requires ' + needs.name
  } else {
    console.log('Running ' + name)
    try {
      action(row)
    } catch (error) {
      console.error(error)
      if (row.status !== 'failed') row.status = error.code === 'ENOENT' || error instanceof SyntaxError ? 'unavailable' : 'failed'
      row.summary = 'Evidence missing or invalid. See command output.'
    }
  }
  row.ms = Math.round(performance.now() - start)
  console.log(row.status, name, row.summary)
  return row
}
async function checkAsync(name, logName, cmd, collect, { required = true, needs } = {}) {
  const row = { name, required, status: 'unavailable' }
  checks.push(row)
  const start = performance.now()
  if (needs && needs.status !== 'passed') {
    row.status = 'skipped'
    row.summary = 'Requires ' + needs.name
  } else {
    console.log('Running ' + name)
    try {
      row.command = cmd
      const { text, exit } = await runAsync(cmd, logName)
      row.exit = exit
      row.status = exit === 0 ? 'passed' : exit === 2 && cmd.includes('scripts/test.ps1') ? 'unavailable' : 'failed'
      row.summary = 'Exit ' + exit
      if (exit !== 0) console.error(text.slice(-4000))
      collect?.(row, text)
    } catch (error) {
      console.error(error)
      if (row.status !== 'failed') row.status = error.code === 'ENOENT' || error instanceof SyntaxError ? 'unavailable' : 'failed'
      row.summary = 'Evidence missing or invalid. See command output.'
    }
  }
  row.ms = Math.round(performance.now() - start)
  console.log(row.status, name, row.summary)
  return row
}
function command(name, cmd, collect, options) {
  return check(name, row => {
    row.command = cmd
    const { text, exit } = run(cmd)
    row.exit = exit
    row.status = exit === 0 ? 'passed' : exit === 2 && cmd.includes('scripts/test.ps1') ? 'unavailable' : 'failed'
    row.summary = 'Exit ' + exit
    if (exit !== 0) console.error(text.slice(-4000))
    collect?.(row, text)
  }, options)
}
function value(cmd) {
  const { text, exit } = run(cmd)
  if (exit !== 0 || !text) throw Error(cmd + ' failed')
  return text.split(/\r?\n/)[0]
}
async function valueAsync(cmd) {
  const { text, exit } = await runAsync(cmd, 'tool-' + cmd.replaceAll(/[^a-z0-9]+/gi, '-'))
  if (exit !== 0 || !text) throw Error(cmd + ' failed')
  return text.split(/\r?\n/)[0]
}
const suite = 'pwsh -NoProfile -File scripts/test.ps1 -Suite '

function parseRustTests(row, log) {
  const contracts = invariants(log)
  const cargoCount = result => [...log.matchAll(new RegExp('^test .+ \\.\\.\\. ' + result + '\\r?$', 'gm'))].length
  const nextestCount = result => [...log.matchAll(new RegExp('^\\s*' + result + '\\s+\\[\\s*[\\d.]+s\\](?:\\s+\\(\\s*\\d+\\/\\d+\\))?\\s+\\S+\\s+\\S+\\s*$', 'gm'))].length
  row.passed = cargoCount('ok') + nextestCount('PASS')
  row.failed = cargoCount('FAILED') + nextestCount('(?:FAIL|TIMEOUT|LEAK)')
  row.summary = row.passed + ' passed, ' + row.failed + ' failed'
  if (row.failed) row.status = 'failed'
  else if (row.exit === 0 && !row.passed) row.status = 'unavailable'
  return contracts
}

function finishRustChecks(rustTests, contracts, { skipCosts = false } = {}) {
  check('Rust coverage', row => {
    const data = read(join(output, 'coverage/rust-coverage.json'))
    const totals = data.data?.[0]?.totals
    if (!totals?.lines?.count) throw Error('Empty Rust coverage summary')
    const relative = path => path.replaceAll('\\', '/').replace(process.cwd().replaceAll('\\', '/') + '/', '')
    const files = Object.fromEntries((data.data[0].files ?? []).map(f => [
      relative(f.filename),
      { lines: f.summary.lines, regions: f.summary.regions, functions: f.summary.functions },
    ]))
    const lcov = readFileSync(join(output, 'coverage/rust.lcov'), 'utf8')
    for (const [, filename, record] of lcov.matchAll(/^SF:([^\r\n]+)\r?\n([\s\S]*?)^end_of_record/gm)) {
      const path = relative(filename)
      if (!files[path] || !/^contracts\/(checkout|arrangement)\/src\/(?!test)[^/]+\.rs$/.test(path)) continue
      files[path].contractLines = contractLines(files[path].lines, readFileSync(path, 'utf8'), record)
    }
    const group = (prefix, contract = false) => {
      const selected = Object.entries(files).filter(([path]) => path.startsWith(prefix) &&
        (!contract || !path.split('/').pop().startsWith('test')))
      const count = selected.reduce((n, [, file]) => n + (file.contractLines ?? file.lines).count, 0)
      const covered = selected.reduce((n, [, file]) => n + file.lines.covered, 0)
      return { count, covered, percent: count ? 100 * covered / count : 0 }
    }
    const modules = {
      checkout: group('contracts/checkout/src/', true),
      arrangement: group('contracts/arrangement/src/', true),
      audio: group('crates/audio/src/'),
      verification: group('crates/verification/src/'),
      package: group('crates/package/src/'),
      cli: group('crates/cli/src/'),
    }
    write('coverage/rust-coverage-summary', {
      total: { lines: totals.lines, regions: totals.regions, functions: totals.functions },
      modules,
      files,
    })
    row.summary = 'Native ' + ['lines', 'regions', 'functions'].map(k => k + ' ' + totals[k].percent.toFixed(2) + '%').join(', ')
    row.summary += ' · ' + Object.entries(modules)
      .map(([name, value]) => name + ' ' + value.percent.toFixed(2) + '%').join(', ')
    // Regression floors from the 22 December 2026 workspace run.
    const floors = { lines: 90, regions: 88, functions: 85 }
    const moduleFloors = excludeArrangement
      ? { checkout: 100, audio: 98, verification: 98, package: 95, cli: 90 }
      : { checkout: 100, arrangement: 100, audio: 98, verification: 98, package: 95, cli: 90 }
    const failures = Object.entries(moduleFloors)
      .filter(([name, floor]) => modules[name].percent < floor)
      .map(([name, floor]) => name + ' below ' + floor + '%')
    const ok = Object.entries(floors).every(([name, floor]) => totals[name].percent >= floor) && !failures.length
    row.status = ok ? 'passed' : 'failed'
    if (!ok) row.summary += ' (below floors 90/88/85' + (failures.length ? '; ' + failures.join('; ') : '') + ')'
  }, { needs: rustTests })
  check('Contract invariants', row => {
    const active = excludeArrangement
      ? contracts.filter(c => c.contract !== 'stemproof_arrangement_checkout')
      : contracts
    row.status = ['failed', 'unavailable', 'skipped'].find(status => active.some(c => c.status === status)) ?? 'passed'
    row.summary = active.filter(c => c.status === 'passed').length + '/' + active.length + ' settlement, rollback and replay checks'
  })
  write('contract-invariants', contracts)
  if (!skipCosts) {
    command('Checkout host estimates', 'node scripts/checkout-costs.mjs', null, { needs: rustTests })
  }
  return contracts
}

function runRustChecks({ skipCosts = false } = {}) {
  let contracts = invariants('')
  const toolArg = rustTestTool === 'nextest' ? ' -TestTool nextest' : ''
  const exclArg = excludeArrangement ? ' -ExcludeArrangement' : ''
  const rustTests = command('Rust tests', suite + 'cargo -Coverage' + toolArg + exclArg, (row, log) => {
    contracts = parseRustTests(row, log)
  })
  return finishRustChecks(rustTests, contracts, { skipCosts })
}

function collectLint(row, text) {
  const { diagnostics, number_of_files } = JSON.parse(text)
  row.diagnostics = diagnostics
  const warnings = diagnostics.filter(d => d.severity === 'warning').length
  row.summary = number_of_files + ' files, ' + warnings + ' warnings, ' + (diagnostics.length - warnings) + ' errors'
  if (diagnostics.some(d => d.severity === 'error')) row.status = 'failed'
  else if (!number_of_files) row.status = 'unavailable'
}

function collectAudit(row, text) {
  report.audit = JSON.parse(text)
  Object.assign(row, securityDecision(report.audit))
  if (row.exit !== 0) Object.assign(row, { status: 'failed', required: true })
}

function collectBenchmark(row) {
  const b = report.benchmark = read('dist/benchmark.json')
  if (b.httpRequests !== 0 || b.webSockets !== 0 || !(b.first > 0 && b.regularPeak > 0 && b.warm.length)) row.status = 'failed'
  row.summary = b.httpRequests + ' HTTP(S) and ' + b.webSockets + ' WebSocket attempts, first ' + b.first + ' ms, warm ' + b.warm.join('/') + ' ms, renderer peaks summed ' + b.regularPeak + ' MiB'
}

const compiledCommand = 'cargo test --locked --offline -p stemproof-arrangement-checkout --features private-offers compiled' +
  (windowsCi ? ' --profile contract-tests' : '')

function collectCompiledContracts(row, log) {
  if (row.status !== 'passed') return
  for (const name of ['compiled_exact_transfer_authorization', 'compiled_settlement_rollback_and_replay',
    'browser_signature_settles_on_compiled_candidate']) {
    if (!log.includes('::' + name + ' ... ok')) throw Error('Missing compiled contract result for ' + name)
  }
  row.summary = 'Both optimized variants checked for exact transfer authorization, settlement, rollback, replay and private permissions'
}

function runBuildIntegrity(build, { deferCompiled = false } = {}) {
  if (!deferCompiled) {
    command('Compiled arrangement contracts', compiledCommand, collectCompiledContracts, { needs: build })
  }
  const skipContracts = process.env.STEMPROOF_SKIP_CONTRACTS === '1'
  const checkedPaths = skipContracts
    ? artifactPaths.filter(p => !p.endsWith('checkout.wasm'))
    : artifactPaths
  const integrity = check('Build integrity', row => {
    for (const path of checkedPaths) {
      const bytes = readFileSync(path)
      if (!bytes.length) throw Error('Empty ' + path)
      manifest.artifacts.push({ path, bytes: bytes.length, sha256: hash('sha256', bytes) })
    }
    for (const path of ['dist/SHA256SUMS', 'dist/integrations/SHA256SUMS']) {
      const prefix = path.slice(0, path.lastIndexOf('/') + 1)
      const sums = readFileSync(path, 'utf8').trim().split(/\r?\n/)
      const downloads = manifest.artifacts.filter(a => a.path.startsWith(prefix) && !a.path.slice(prefix.length).includes('/'))
      if (!downloads.every(a => sums.includes(a.sha256 + '  ' + a.path.slice(prefix.length)))) {
        throw Error('Download checksum mismatch in ' + path)
      }
    }
    row.status = 'passed'
    row.summary = (checkedPaths.length - 2) + ' artifacts and two lockfiles hashed with SHA-256, download checksums matched'
  }, { needs: build })
  write('build-manifest', { ...manifest, status: integrity.status })
  return integrity
}

if (rustCi) {
  check('Tool versions', row => {
    for (const name of ['rustc', 'cargo', 'cargo llvm-cov']) {
      manifest.tools[name] = value(name + ' --version')
    }
    row.summary = Object.entries(manifest.tools).map(([name, version]) =>
      name + ' ' + version.replace(/^\S+ (?=\d)/, '')).join(', ')
    row.status = 'passed'
  })
  if (!skipLint) {
    command('Rust formatting', 'cargo fmt --all -- --check')
    command('Clippy', 'cargo clippy --offline --locked --workspace --all-targets -- -D warnings')
  }
  runRustChecks({ skipCosts })
  report.finished = new Date().toISOString()
  report.status = requiredPassed(checks) ? 'passed' : 'failed'
  write('rust-partial', { commit: value('git rev-parse HEAD'), started: report.started, finished: report.finished, tools: manifest.tools, checks, status: report.status })
  console.log('Rust CI checks ' + report.status)
  if (report.status !== 'passed') process.exitCode = 1
} else if (windowsCi) {
  const splitCi = process.env.STEMPROOF_SPLIT_CI === '1'
  const skipCompiled = process.env.STEMPROOF_SKIP_COMPILED === '1'
  check('Source identity', row => {
    const commit = value('git rev-parse HEAD')
    const status = run('git status --porcelain=v1 --untracked-files=all')
    if (status.exit !== 0) throw Error('Git status failed')
    const changes = status.text ? status.text.split(/\r?\n/) : []
    const autocrlf = run('git config --get --default false core.autocrlf').text.trim()
    report.source = { commit, dirty: !!changes.length, changes, autocrlf }
    manifest.source = report.source
    row.summary = commit + (changes.length ? ' · ' + changes.length + ' changed paths' : ' · clean')
    row.status = process.env.GITHUB_ACTIONS === 'true' && (changes.length || process.env.GITHUB_SHA !== commit) ? 'failed' : 'passed'
  })
  {
    const row = { name: 'Tool versions', required: true, status: 'unavailable' }
    checks.push(row)
    const start = performance.now()
    console.log('Running Tool versions')
    try {
      const names = ['pnpm', 'rustc', 'cargo', 'stellar', 'wasm-bindgen', 'pwsh', 'pnpm exec oxlint', 'pnpm exec tsc']
      const entries = await Promise.all(names.map(async name => [name, await valueAsync(name + ' --version')]))
      for (const [name, version] of entries) manifest.tools[name] = version
      row.summary = Object.entries(manifest.tools).map(([name, version]) =>
        name.replace('pnpm exec ', '') + ' ' + version.replace(/^\S+ (?=\d)/, '')).join(', ')
      row.status = 'passed'
    } catch (error) {
      console.error(error)
      row.status = error.code === 'ENOENT' || error instanceof SyntaxError ? 'unavailable' : 'failed'
      row.summary = 'Evidence missing or invalid. See command output.'
    }
    row.ms = Math.round(performance.now() - start)
    console.log(row.status, row.name, row.summary)
  }
  // Run build-independent checks alongside the production build.
  // The native test harness reads the optimized WASM only at runtime.
  const buildCommand = process.env.STEMPROOF_ASSEMBLE_ONLY === '1'
    ? 'pwsh -NoProfile -File scripts/build.ps1 -AssembleOnly'
    : 'pnpm build'
  const [build, harness] = await Promise.all([
    checkAsync('Production build and SDK replay', 'build', buildCommand),
    ...(!skipCompiled ? [checkAsync('Compile contract test harness', 'compile-contracts', compiledCommand + ' --no-run')] : [Promise.resolve(null)]),
    checkAsync('Quality report tests', 'quality-tests', 'node --test scripts/quality.test.mjs scripts/mutation-merge.test.mjs'),
    checkAsync('TypeScript lint', 'lint', 'pnpm --silent lint --format json', collectLint),
  ])
  const integrity = runBuildIntegrity(build, { deferCompiled: true })
  if (build.status === 'passed') {
    for (const file of ['target/vitest-parity.json', 'target/parity.json', 'dist/benchmark.json']) rmSync(file, { force: true })
  }
  let parityAssertions = []
  await Promise.all([
    ...(!skipCompiled ? [checkAsync('Compiled arrangement contracts', 'compiled-contracts', compiledCommand,
      collectCompiledContracts, { needs: build.status === 'passed' ? harness : build })] : []),
    ...(!splitCi ? [
      checkAsync('Dependency and secret scans', 'audit', 'node scripts/security.mjs', collectAudit),
      checkAsync('Independent rebuild', 'reproduce', 'pwsh -NoProfile -File scripts/reproduce-build.ps1', row => {
        if (row.status === 'passed') row.summary = 'Opposite Git autocrlf settings, identical SHA-256 for all ' + artifactPaths.length + ' files'
      }, { needs: integrity }),
    ] : []),
    checkAsync('Root type checking', 'tsc-root', 'pnpm exec tsc --noEmit', null, { needs: build }),
    checkAsync('Workspace type checking', 'tsc-workspace', 'pnpm -r run typecheck', null, { needs: build }),
    checkAsync('Parity test suite', 'parity', 'pnpm exec vitest run tests/parity/tampered.test.ts --reporter=default --reporter=json --outputFile.json=target/vitest-parity.json', (row) => {
      if (row.status === 'unavailable') return
      const results = read('target/vitest-parity.json')
      parityAssertions = results.testResults.find(t => t.name.replaceAll('\\', '/').endsWith('/tests/parity/tampered.test.ts'))?.assertionResults ?? []
      row.summary = results.numPassedTests + '/' + results.numTotalTests + ' parity tests passed'
      if (!results.numPassedTests || results.numPassedTests !== results.numTotalTests) row.status = 'failed'
    }, { needs: build }),
    checkAsync('Offline verification benchmark', 'bench', 'pnpm bench', collectBenchmark, { needs: build }),
    ...(process.env.STEMPROOF_ASSEMBLE_ONLY === '1'
      ? [checkAsync('SDK consumer check', 'sdk-check', 'node scripts/check-sdk.mjs', null, { needs: build })]
      : []),
  ])
  let cases = []
  const parity = check('CLI, WASM and SDK parity', row => {
    const observed = existsSync('target/parity.json') ? read('target/parity.json') : []
    cases = matrix(parityAssertions, observed)
    row.summary = cases.filter(c => c.status === 'passed').length + '/' + parityAssertions.length + ' adversarial reports matched'
    const complete = cases.length === observed.length && new Set(observed.map(c => c.name)).size === cases.length
    row.status = !cases.length || !observed.length ? 'unavailable' : complete && cases.every(c => c.status === 'passed') ? 'passed' : 'failed'
  }, { needs: build })
  write('verification-matrix', { status: parity.status, cases })
  report.finished = new Date().toISOString()
  report.status = requiredPassed(checks) ? 'passed' : 'failed'
  write('windows-partial', {
    started: report.started,
    finished: report.finished,
    source: report.source,
    audit: report.audit,
    benchmark: report.benchmark,
    tools: manifest.tools,
    checks,
    status: report.status,
  })
  console.log('Windows CI checks ' + report.status)
  if (report.status !== 'passed') process.exitCode = 1
} else {
  check('Source identity', row => {
    const commit = value('git rev-parse HEAD')
    const status = run('git status --porcelain=v1 --untracked-files=all')
    if (status.exit !== 0) throw Error('Git status failed')
    const changes = status.text ? status.text.split(/\r?\n/) : []
    report.source = { commit, dirty: !!changes.length, changes }
    manifest.source = report.source
    row.summary = commit + (changes.length ? ' · ' + changes.length + ' changed paths' : ' · clean')
    row.status = process.env.GITHUB_ACTIONS === 'true' && (changes.length || process.env.GITHUB_SHA !== commit) ? 'failed' : 'passed'
  })
  check('Tool versions', row => {
    for (const name of ['pnpm', 'rustc', 'cargo', 'cargo llvm-cov', 'cargo mutants', 'stellar', 'wasm-bindgen', 'pwsh', 'pnpm exec oxlint', 'pnpm exec tsc']) {
      manifest.tools[name] = value(name + ' --version')
    }
    row.summary = Object.entries(manifest.tools).map(([name, version]) =>
      name.replace('pnpm exec ', '') + ' ' + version.replace(/^\S+ (?=\d)/, '')).join(', ')
    row.status = 'passed'
  })
  command('Quality report tests', 'node --test scripts/quality.test.mjs scripts/mutation-merge.test.mjs')
  command('Rust formatting', 'cargo fmt --all -- --check')
  command('Clippy', 'cargo clippy --offline --locked --workspace --all-targets -- -D warnings')
  const contracts = runRustChecks()
  command('TypeScript lint', 'pnpm --silent lint --format json', collectLint)
  command('Dependency and secret scans', 'node scripts/security.mjs', collectAudit)
  const build = command('Production build and SDK replay', 'pnpm build')
  runBuildIntegrity(build)
  command('Root type checking', 'pnpm exec tsc --noEmit', null, { needs: build })
  command('Workspace type checking', 'pnpm -r run typecheck', null, { needs: build })

  if (build.status === 'passed') {
    for (const file of ['target/vitest-vitest.json', 'target/parity.json', 'coverage/unit/coverage-summary.json',
      'target/playwright.json', 'dist/benchmark.json']) rmSync(file, { force: true })
  }
  let assertions = []
  const vitest = command('Vitest', suite + 'vitest -SkipBindings -Coverage', row => {
    if (row.status === 'unavailable') return
    const results = read('target/vitest-vitest.json')
    assertions = results.testResults.find(t => t.name.replaceAll('\\', '/').endsWith('/tests/parity/tampered.test.ts'))?.assertionResults ?? []
    row.summary = results.numPassedTests + '/' + results.numTotalTests + ' tests passed'
    row.failedTests = results.testResults.flatMap(t => t.assertionResults.filter(a => a.status === 'failed').map(a => a.fullName))
    if (!results.numPassedTests || results.numPassedTests !== results.numTotalTests) row.status = 'failed'
  }, { needs: build })
  check(wasmCheck, row => Object.assign(row, wasmResult(read(join(output, wasmSummary)))), { needs: build })
  check('TypeScript coverage', row => {
    const summary = read('coverage/unit/coverage-summary.json')
    const relative = Object.fromEntries(Object.entries(summary).map(([path, data]) =>
      [path.replaceAll('\\', '/').replace(process.cwd().replaceAll('\\', '/') + '/', ''), data]))
    write('coverage/coverage-summary', relative)
    row.summary = ['lines', 'branches', 'functions', 'statements'].map(k => k + ' ' + summary.total[k].pct + '%').join(', ')
    row.status = vitest.status === 'passed' ? 'passed' : 'unavailable'
  }, { needs: build })
  let cases = []
  const parity = check('CLI, WASM and SDK parity', row => {
    const observed = existsSync('target/parity.json') ? read('target/parity.json') : []
    cases = matrix(assertions, observed)
    row.summary = cases.filter(c => c.status === 'passed').length + '/' + assertions.length + ' adversarial reports matched'
    const complete = cases.length === observed.length && new Set(observed.map(c => c.name)).size === cases.length
    row.status = !cases.length || !observed.length ? 'unavailable' : complete && cases.every(c => c.status === 'passed') ? 'passed' : 'failed'
  }, { needs: build })
  write('verification-matrix', { status: parity.status, cases })
  command('Isolated browser journeys', suite + 'browser -SkipBuild', row => {
    if (row.status === 'unavailable') return
    row.stats = read('target/playwright.json').stats
    if (!row.stats.expected || row.stats.unexpected || row.stats.skipped || row.stats.flaky) row.status = 'failed'
    row.summary = row.stats.expected + ' expected, ' + row.stats.unexpected + ' unexpected, ' + row.stats.skipped + ' skipped, ' + row.stats.flaky + ' flaky'
  }, { needs: build })
  command('Offline verification benchmark', 'pnpm bench', collectBenchmark, { needs: build })

  report.finished = new Date().toISOString()
  report.status = requiredPassed(checks) ? 'passed' : 'failed'
  write('report', report)
  writeFileSync(output + '/report.md', markdown(report, contracts, cases, manifest))
  console.log('Required checks ' + report.status + '. See dist/quality/report.md')
  if (report.status !== 'passed') process.exitCode = 1
}
