import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { contractLines } from './quality-evidence.mjs'

function sumMetric(a, b, key) {
  const count = (a?.[key]?.count ?? 0) + (b?.[key]?.count ?? 0)
  const covered = (a?.[key]?.covered ?? 0) + (b?.[key]?.covered ?? 0)
  return {
    ...(a?.[key] ?? {}),
    count,
    covered,
    ...('notcovered' in (a?.[key] ?? {}) || 'notcovered' in (b?.[key] ?? {}) ? { notcovered: count - covered } : {}),
    percent: count ? (100 * covered) / count : 0,
  }
}

export function mergeRustCoverage(qualityDir = 'dist/quality', arrDir = 'target/partials/rust-arrangement-partial') {
  const mainCovPath = join(qualityDir, 'coverage/rust-coverage.json')
  const arrCovPath = join(arrDir, 'coverage/rust-coverage.json')
  const mainLcovPath = join(qualityDir, 'coverage/rust.lcov')
  const arrLcovPath = join(arrDir, 'coverage/rust.lcov')
  const partialPath = join(qualityDir, 'rust-partial.json')
  const arrMetaPath = join(arrDir, 'arrangement-meta.json')
  const invPath = join(qualityDir, 'contract-invariants.json')

  for (const p of [mainCovPath, arrCovPath, mainLcovPath, arrLcovPath, partialPath, arrMetaPath, invPath]) {
    if (!existsSync(p)) throw Error('Missing Rust coverage merge input: ' + p)
  }

  const mainCov = JSON.parse(readFileSync(mainCovPath, 'utf8'))
  const arrCov = JSON.parse(readFileSync(arrCovPath, 'utf8'))
  const mainLcov = readFileSync(mainLcovPath, 'utf8')
  const arrLcov = readFileSync(arrLcovPath, 'utf8')
  const partial = JSON.parse(readFileSync(partialPath, 'utf8'))
  const arrMeta = JSON.parse(readFileSync(arrMetaPath, 'utf8'))
  const mainInv = JSON.parse(readFileSync(invPath, 'utf8'))

  const byFile = new Map()
  for (const f of mainCov.data?.[0]?.files ?? []) {
    byFile.set(f.filename.replaceAll('\\', '/'), f)
  }
  const sharedPrefixes = ['/contracts/checkout/src/', '/circuits/private-terms/plonk/']
  for (const f of arrCov.data?.[0]?.files ?? []) {
    const key = f.filename.replaceAll('\\', '/')
    if (byFile.has(key)) {
      if (!sharedPrefixes.some(p => key.includes(p))) {
        throw Error('Unexpected overlapping Rust coverage file: ' + key)
      }
      // Keep the main workspace entry for shared #[path] files (conservative).
      continue
    }
    byFile.set(key, f)
  }

  const mergedFiles = [...byFile.values()].sort((a, b) => a.filename.localeCompare(b.filename))
  const metricKeys = ['lines', 'regions', 'functions', 'branches', 'instantiations', 'mcdc']
  const totals = {}
  for (const k of metricKeys) {
    totals[k] = mergedFiles.reduce(
      (acc, f) => sumMetric({ [k]: acc }, f.summary, k),
      { count: 0, covered: 0, ...(k === 'branches' || k === 'mcdc' || k === 'regions' ? { notcovered: 0 } : {}), percent: 0 },
    )
  }
  const mergedCov = {
    ...mainCov,
    data: [{ files: mergedFiles, totals }],
  }
  const mergedLcov = mainLcov.trimEnd() + '\n' + arrLcov.trimEnd() + '\n'
  writeFileSync(mainCovPath, JSON.stringify(mergedCov, null, 2) + '\n')
  writeFileSync(mainLcovPath, mergedLcov)

  const relative = path => {
    const norm = path.replaceAll('\\', '/')
    for (const marker of ['/contracts/', '/crates/', '/circuits/']) {
      const idx = norm.indexOf(marker)
      if (idx >= 0) return norm.slice(idx + 1)
    }
    return norm
  }
  const fileMap = Object.fromEntries(mergedFiles.map(f => [
    relative(f.filename),
    { lines: f.summary.lines, regions: f.summary.regions, functions: f.summary.functions },
  ]))
  for (const [, filename, record] of mergedLcov.matchAll(/^SF:([^\r\n]+)\r?\n([\s\S]*?)^end_of_record/gm)) {
    const rel = relative(filename)
    if (!fileMap[rel] || !/^contracts\/(checkout|arrangement)\/src\/(?!test)[^/]+\.rs$/.test(rel)) continue
    if (!existsSync(rel)) continue
    fileMap[rel].contractLines = contractLines(fileMap[rel].lines, readFileSync(rel, 'utf8'), record)
  }
  const group = (prefix, contract = false) => {
    const selected = Object.entries(fileMap).filter(([path]) => path.startsWith(prefix) &&
      (!contract || !path.split('/').pop().startsWith('test')))
    const count = selected.reduce((n, [, file]) => n + (file.contractLines ?? file.lines).count, 0)
    const covered = selected.reduce((n, [, file]) => n + file.lines.covered, 0)
    return { count, covered, percent: count ? (100 * covered) / count : 0 }
  }
  const modules = {
    checkout: group('contracts/checkout/src/', true),
    arrangement: group('contracts/arrangement/src/', true),
    audio: group('crates/audio/src/'),
    verification: group('crates/verification/src/'),
    package: group('crates/package/src/'),
    cli: group('crates/cli/src/'),
  }
  writeFileSync(join(qualityDir, 'coverage/rust-coverage-summary.json'), JSON.stringify({
    total: { lines: totals.lines, regions: totals.regions, functions: totals.functions },
    modules,
    files: fileMap,
  }, null, 2) + '\n')

  const mergedInv = mainInv.map(row => {
    if (row.contract !== 'stemproof_arrangement_checkout') return row
    const hit = (arrMeta.invariants ?? []).find(r => r.contract === row.contract && r.test === row.test)
    return hit ?? row
  })
  writeFileSync(invPath, JSON.stringify(mergedInv, null, 2) + '\n')

  const testRow = partial.checks.find(c => c.name === 'Rust tests')
  const covRow = partial.checks.find(c => c.name === 'Rust coverage')
  const invRow = partial.checks.find(c => c.name === 'Contract invariants')
  if (!testRow || !covRow || !invRow) throw Error('Incomplete rust-partial.json checks')

  testRow.passed = (testRow.passed ?? 0) + (arrMeta.passed ?? 0)
  testRow.failed = (testRow.failed ?? 0) + (arrMeta.failed ?? 0)
  testRow.ms = Math.max(testRow.ms ?? 0, arrMeta.ms ?? 0)
  testRow.summary = `${testRow.passed} passed, ${testRow.failed} failed`
  if (arrMeta.exit !== 0 || testRow.failed || !arrMeta.passed) {
    testRow.status = 'failed'
    testRow.exit = arrMeta.exit || 1
  }

  const floors = { lines: 90, regions: 88, functions: 85 }
  const moduleFloors = { checkout: 100, arrangement: 100, audio: 98, verification: 98, package: 95, cli: 90 }
  const failures = Object.entries(moduleFloors)
    .filter(([name, floor]) => modules[name].percent < floor)
    .map(([name, floor]) => `${name} below ${floor}%`)
  const covOk = testRow.status === 'passed' &&
    Object.entries(floors).every(([name, floor]) => totals[name].percent >= floor) &&
    !failures.length
  covRow.status = covOk ? 'passed' : 'failed'
  covRow.summary = 'Native ' + ['lines', 'regions', 'functions'].map(k => k + ' ' + totals[k].percent.toFixed(2) + '%').join(', ')
  covRow.summary += ' · ' + Object.entries(modules).map(([name, v]) => name + ' ' + v.percent.toFixed(2) + '%').join(', ')
  if (!covOk) covRow.summary += ` (below floors 90/88/85${failures.length ? '; ' + failures.join('; ') : ''})`

  invRow.status = ['failed', 'unavailable', 'skipped'].find(s => mergedInv.some(c => c.status === s)) ?? 'passed'
  invRow.summary = `${mergedInv.filter(c => c.status === 'passed').length}/${mergedInv.length} settlement, rollback and replay checks`

  partial.status = partial.checks.every(c => !c.required || c.status === 'passed') ? 'passed' : 'failed'
  writeFileSync(partialPath, JSON.stringify(partial, null, 2) + '\n')
  console.log('Merged Rust coverage:', covRow.summary)
  console.log('Merged Rust tests:', testRow.summary)
  console.log('Merged invariants:', invRow.summary)
  if (partial.status !== 'passed') process.exitCode = 1
  return partial
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  if (process.argv[2] === '--write-arrangement-meta') {
    const [, , , logPath, exitArg, msArg] = process.argv
    const log = readFileSync(logPath, 'utf8')
    const { invariants } = await import('./quality-evidence.mjs')
    const nextestCount = result => [...log.matchAll(new RegExp('^\\s*' + result + '\\s+\\[\\s*[\\d.]+s\\](?:\\s+\\(\\s*\\d+\\/\\d+\\))?\\s+\\S+\\s+\\S+\\s*$', 'gm'))].length
    const passed = nextestCount('PASS')
    const failed = nextestCount('(?:FAIL|TIMEOUT|LEAK)')
    const meta = {
      exit: Number(exitArg),
      ms: Number(msArg),
      passed,
      failed,
      invariants: invariants(log).filter(r => r.contract === 'stemproof_arrangement_checkout'),
    }
    writeFileSync('dist/quality/arrangement-meta.json', JSON.stringify(meta, null, 2) + '\n')
    console.log(`arrangement meta: ${passed} passed, ${failed} failed, exit ${meta.exit}`)
    if (meta.exit !== 0 || failed || !passed) process.exitCode = 1
  } else {
    mergeRustCoverage()
  }
}
