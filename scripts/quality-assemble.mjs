import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { requiredPassed, securityDecision } from './quality-evidence.mjs'
import { markdown } from './quality-markdown.mjs'
import { mergeWasm, wasmCheck, wasmResult, wasmSummary } from './wasm-coverage.mjs'

const VITEST_PROJECTS = ['signing', 'service', 'replay']
const PLAYWRIGHT_SHARDS = [1, 2, 3, 4, 5, 6]

const CHECK_ORDER = [
  'Source identity',
  'Tool versions',
  'Quality report tests',
  'Rust formatting',
  'Clippy',
  'Rust tests',
  'Rust coverage',
  'Contract invariants',
  'Checkout host estimates',
  'TypeScript lint',
  'Dependency and secret scans',
  'Production build and SDK replay',
  'Compiled arrangement contracts',
  'Build integrity',
  'Independent rebuild',
  'Root type checking',
  'Workspace type checking',
  'Vitest',
  wasmCheck,
  'TypeScript coverage',
  'CLI, WASM and SDK parity',
  'Isolated browser journeys',
  'Offline verification benchmark',
]

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function maybeReadJson(path) {
  return existsSync(path) ? readJson(path) : null
}

function summarizeVitest(root, buildPassed) {
  const row = { name: 'Vitest', required: true, status: 'unavailable', ms: 0, summary: 'Evidence missing' }
  if (!buildPassed) {
    return { ...row, status: 'skipped', summary: 'Requires Production build and SDK replay' }
  }
  const missing = []
  let passed = 0
  let total = 0
  const failedTests = []
  for (const project of VITEST_PROJECTS) {
    const file = join(root, 'target/vitest-shards', `vitest-${project}.json`)
    if (!existsSync(file)) {
      missing.push(project)
      continue
    }
    const data = readJson(file)
    passed += data.numPassedTests ?? 0
    total += data.numTotalTests ?? 0
    for (const suite of data.testResults ?? []) {
      const duration = Math.round((suite.endTime ?? 0) - (suite.startTime ?? 0))
      if (duration > 0) row.ms += duration
      for (const assertion of suite.assertionResults ?? []) {
        if (assertion.status === 'failed') failedTests.push(assertion.fullName)
      }
    }
  }
  row.failedTests = failedTests
  if (missing.length) {
    row.status = 'unavailable'
    row.summary = `Missing Vitest shard(s): ${missing.join(', ')}`
  } else if (!passed || passed !== total || failedTests.length) {
    row.status = 'failed'
    row.summary = `${passed}/${total} tests passed`
  } else {
    row.status = 'passed'
    row.summary = `${passed}/${total} tests passed`
  }
  return row
}

function summarizeCoverage(root, vitestStatus, buildPassed) {
  const row = { name: 'TypeScript coverage', required: true, status: 'unavailable', ms: 0, summary: 'Evidence missing' }
  if (!buildPassed) {
    return { ...row, status: 'skipped', summary: 'Requires Production build and SDK replay' }
  }
  const unitSummaryPath = join(root, 'coverage/unit/coverage-summary.json')
  const mergedSummaryPath = join(root, 'coverage/coverage-summary.json')
  const sourcePath = existsSync(mergedSummaryPath) ? mergedSummaryPath : unitSummaryPath
  if (!existsSync(sourcePath)) {
    return { ...row, summary: 'Missing coverage summary' }
  }
  const summary = readJson(sourcePath)
  const prefix = root.replaceAll('\\', '/') + '/'
  const relative = Object.fromEntries(Object.entries(summary).map(([path, data]) => [
    path.replaceAll('\\', '/').replace(prefix, ''),
    data,
  ]))
  mkdirSync(join(root, 'dist/quality/coverage'), { recursive: true })
  writeFileSync(join(root, 'dist/quality/coverage/coverage-summary.json'), JSON.stringify(relative, null, 2) + '\n')
  const unitText = existsSync(unitSummaryPath)
    ? (() => {
        const u = readJson(unitSummaryPath).total
        return `unit ${u.lines.pct}%/${u.branches.pct}%/${u.functions.pct}%/${u.statements.pct}%`
      })()
    : null
  const total = summary.total
  row.summary = ['lines', 'branches', 'functions', 'statements'].map((k) => `${k} ${total[k].pct}%`).join(', ')
  if (unitText && sourcePath === mergedSummaryPath) row.summary += ` (${unitText})`
  row.status = vitestStatus === 'passed' ? 'passed' : 'unavailable'
  return row
}

function summarizePlaywright(root, buildPassed) {
  const row = { name: 'Isolated browser journeys', required: true, status: 'unavailable', ms: 0, summary: 'Evidence missing' }
  if (!buildPassed) {
    return { ...row, status: 'skipped', summary: 'Requires Production build and SDK replay' }
  }
  const missing = []
  const stats = { expected: 0, unexpected: 0, skipped: 0, flaky: 0, duration: 0 }
  for (const shard of PLAYWRIGHT_SHARDS) {
    const file = join(root, 'target/playwright-shards', `playwright-${shard}.json`)
    if (!existsSync(file)) {
      missing.push(String(shard))
      continue
    }
    const data = readJson(file)
    const s = data.stats ?? {}
    stats.expected += s.expected ?? 0
    stats.unexpected += s.unexpected ?? 0
    stats.skipped += s.skipped ?? 0
    stats.flaky += s.flaky ?? 0
    stats.duration += Math.round(s.duration ?? 0)
  }
  row.ms = stats.duration
  row.stats = stats
  if (missing.length) {
    row.status = 'unavailable'
    row.summary = `Missing Playwright shard(s): ${missing.join(', ')}`
  } else if (!stats.expected || stats.unexpected || stats.skipped || stats.flaky) {
    row.status = 'failed'
    row.summary = `${stats.expected} expected, ${stats.unexpected} unexpected, ${stats.skipped} skipped, ${stats.flaky} flaky`
  } else {
    row.status = 'passed'
    row.summary = `${stats.expected} expected, ${stats.unexpected} unexpected, ${stats.skipped} skipped, ${stats.flaky} flaky`
  }
  return row
}

export function assembleQualityReport(root = process.cwd(), { coverageThresholdsPassed = true } = {}) {
  const output = join(root, 'dist/quality')
  mkdirSync(join(output, 'coverage'), { recursive: true })
  const winPartial = maybeReadJson(join(output, 'windows-partial.json'))
  const rustPartial = maybeReadJson(join(output, 'rust-partial.json'))
  const manifest = maybeReadJson(join(output, 'build-manifest.json')) ?? { tools: {}, artifacts: [] }
  const contracts = maybeReadJson(join(output, 'contract-invariants.json')) ?? []
  const matrixData = maybeReadJson(join(output, 'verification-matrix.json')) ?? { status: 'unavailable', cases: [] }

  const byName = new Map()
  for (const row of [...(winPartial?.checks ?? []), ...(rustPartial?.checks ?? [])]) {
    if (row.name === 'Tool versions' && byName.has('Tool versions')) continue
    byName.set(row.name, row)
  }

  // Merge tool versions from Windows and Linux Rust jobs.
  const mergedTools = { ...(winPartial?.tools ?? manifest.tools), ...rustPartial?.tools }
  manifest.tools = mergedTools
  if (byName.has('Tool versions')) {
    const toolRow = { ...byName.get('Tool versions') }
    toolRow.summary = Object.entries(mergedTools)
      .map(([name, version]) => name.replace('pnpm exec ', '') + ' ' + String(version).replace(/^\S+ (?=\d)/, ''))
      .join(', ')
    if (rustPartial?.checks?.find((c) => c.name === 'Tool versions')?.status === 'failed') {
      toolRow.status = 'failed'
    }
    byName.set('Tool versions', toolRow)
  }

  const buildPassed = byName.get('Production build and SDK replay')?.status === 'passed'
  const vitestRow = summarizeVitest(root, buildPassed)
  byName.set('Vitest', vitestRow)
  const wasmPath = join(output, wasmSummary)
  rmSync(wasmPath, { force: true })
  if (vitestRow.status === 'passed') {
    const row = { name: wasmCheck, required: true, ms: 0 }
    try {
      const wasm = mergeWasm(VITEST_PROJECTS.map(project =>
        readJson(join(root, 'target/vitest-shards', `vitest-wasm-${project}.json`))))
      writeFileSync(wasmPath, JSON.stringify(wasm, null, 2) + '\n')
      byName.set(wasmCheck, { ...row, ...wasmResult(wasm) })
    } catch (error) {
      byName.set(wasmCheck, { ...row, status: 'unavailable', summary: error.message })
    }
  }

  const coverageRow = summarizeCoverage(root, vitestRow.status, buildPassed)
  if (!coverageThresholdsPassed && coverageRow.status === 'passed') {
    coverageRow.status = 'failed'
    coverageRow.summary += ' (threshold check failed)'
  }
  byName.set('TypeScript coverage', coverageRow)

  const playwrightRow = summarizePlaywright(root, buildPassed)
  byName.set('Isolated browser journeys', playwrightRow)

  const checks = CHECK_ORDER.map((name) => byName.get(name) ?? {
    name,
    required: true,
    status: 'unavailable',
    ms: 0,
    summary: 'Evidence missing from partial job report',
  })

  const scan = checks.find(c => c.name === 'Dependency and secret scans')
  if (scan.status !== 'failed') Object.assign(scan, securityDecision(winPartial?.audit))
  const timestamps = [winPartial?.started, rustPartial?.started].filter(Boolean).sort()
  const finishedTimestamps = [winPartial?.finished, rustPartial?.finished, new Date().toISOString()].filter(Boolean).sort()
  const report = {
    started: timestamps[0] ?? new Date().toISOString(),
    finished: finishedTimestamps.at(-1),
    source: winPartial?.source ?? manifest.source,
    audit: winPartial?.audit,
    benchmark: winPartial?.benchmark,
    checks,
    status: requiredPassed(checks) ? 'passed' : 'failed',
  }

  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(output, 'report.md'), markdown(report, contracts, matrixData.cases ?? [], manifest))
  return report
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const coverageFailed = process.argv.includes('--coverage-failed')
  const report = assembleQualityReport(process.cwd(), { coverageThresholdsPassed: !coverageFailed })
  console.log('Required checks ' + report.status + '. See dist/quality/report.md')
  if (report.status !== 'passed') process.exitCode = 1
}
