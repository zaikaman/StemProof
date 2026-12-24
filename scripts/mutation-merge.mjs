import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

function mutationGate(detected, total, minScorePercent) {
  return {
    minScorePercent,
    passed: total > 0 && detected * 100 >= total * minScorePercent,
  }
}

const EXPECTED_TS_FILES = [
  'apps/studio/src/orders/money.ts',
  'apps/studio/src/dashboard/payouts.ts',
  'apps/studio/src/recut/cut.ts',
  'apps/studio/src/catalog/brief.ts',
  'apps/studio/src/catalog/compatibility.ts',
  'apps/studio/src/catalog/editions.ts',
  'apps/studio/src/recut/open.ts',
]

const EXPECTED_RUST_PACKAGES = [
  'stemproof-checkout',
  'stemproof-arrangement-checkout',
]

function findFiles(dir, predicate, results = []) {
  if (!existsSync(dir)) return results
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) findFiles(full, predicate, results)
    else if (predicate(full)) results.push(full)
  }
  return results.sort()
}

function mutantKey(outcome) {
  const m = outcome.scenario?.Mutant
  if (!m) return JSON.stringify(outcome.scenario)
  return `${m.package}:${m.file}:${m.span?.start?.line}:${m.span?.start?.column}:${m.name}:${m.replacement}`
}

export function mergeRustMutations(rustShardsDir, outDir) {
  const files = findFiles(rustShardsDir, (p) => p.replaceAll('\\', '/').endsWith('/mutants.out/outcomes.json'))
  if (!files.length) throw Error(`No Rust mutation outcomes found in ${rustShardsDir}`)
  const seen = new Map()
  const outcomes = []
  let maxExit = 0
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    for (const outcome of data.outcomes ?? []) {
      if (outcome.scenario === 'Baseline') continue
      const key = mutantKey(outcome)
      if (seen.has(key)) throw Error(`Duplicate Rust mutant across shards: ${key}`)
      seen.set(key, true)
      outcomes.push(outcome)
    }
  }
  if (!outcomes.length) throw Error('Merged Rust mutation report is empty')

  const packages = [...new Set(outcomes.map((o) => o.scenario?.Mutant?.package).filter(Boolean))].sort()
  for (const pkg of EXPECTED_RUST_PACKAGES) {
    if (!packages.includes(pkg)) throw Error(`Missing Rust mutation results for package ${pkg}`)
  }

  const caught = outcomes.filter((o) => o.summary === 'CaughtMutant').length
  const missed = outcomes.filter((o) => o.summary === 'MissedMutant')
  const timeout = outcomes.filter((o) => o.summary === 'Timeout').length
  const unviable = outcomes.filter((o) => o.summary === 'Unviable').length
  const total = outcomes.length
  const tested = caught + missed.length + timeout
  const scorePercent = tested > 0 ? Math.round((caught / tested) * 10000) / 100 : 0
  const scoreExcludingTimeoutPercent = caught + missed.length > 0
    ? Math.round((caught / (caught + missed.length)) * 10000) / 100
    : 0
  if (missed.length > 0) maxExit = 2
  if (timeout > 0 && maxExit === 0) maxExit = 3

  const missedMutants = missed.map((o) => {
    const m = o.scenario.Mutant
    return {
      package: m.package,
      file: m.file,
      line: m.span.start.line,
      name: m.name,
      replacement: m.replacement,
    }
  })

  const summary = {
    finished: new Date().toISOString(),
    packages,
    shard: '',
    total,
    caught,
    missed: missed.length,
    timeout,
    unviable,
    tested,
    scorePercent,
    scoreExcludingTimeoutPercent,
    ...mutationGate(caught, tested, 95),
    exitCode: maxExit,
    missedMutants,
  }

  mkdirSync(join(outDir, 'mutants.out'), { recursive: true })
  writeFileSync(join(outDir, 'mutants.out', 'outcomes.json'), JSON.stringify({ total_mutants: total, outcomes }, null, 2) + '\n')
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  return { shards: files.length, summary }
}

function countTsMutants(filesMap) {
  const counts = { killed: 0, timeout: 0, survived: 0, noCoverage: 0, compileError: 0, runtimeError: 0, ignored: 0 }
  for (const fileData of Object.values(filesMap)) {
    for (const m of fileData.mutants ?? []) {
      switch (m.status) {
        case 'Killed': counts.killed++; break
        case 'Timeout': counts.timeout++; break
        case 'Survived': counts.survived++; break
        case 'NoCoverage': counts.noCoverage++; break
        case 'CompileError': counts.compileError++; break
        case 'RuntimeError': counts.runtimeError++; break
        case 'Ignored': counts.ignored++; break
        default: break
      }
    }
  }
  const detected = counts.killed + counts.timeout
  const undetected = counts.survived + counts.noCoverage
  const totalValid = detected + undetected
  const scorePercent = totalValid > 0 ? Math.round((detected / totalValid) * 10000) / 100 : 0
  return { ...counts, detected, undetected, totalValid, scorePercent, ...mutationGate(detected, totalValid, 90) }
}

export function mergeTsMutations(tsShardsDir, outFile) {
  const files = findFiles(tsShardsDir, (p) => p.replaceAll('\\', '/').endsWith('.json'))
  if (!files.length) throw Error(`No TypeScript mutation reports found in ${tsShardsDir}`)
  let base = null
  const mergedFiles = {}
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data.files || typeof data.files !== 'object') throw Error(`Invalid Stryker report: ${file}`)
    if (!base) {
      base = { ...data }
      delete base.files
    }
    for (const [name, content] of Object.entries(data.files)) {
      const normalized = name.replaceAll('\\', '/')
      if (mergedFiles[normalized]) throw Error(`Duplicate TypeScript mutated file across shards: ${normalized}`)
      mergedFiles[normalized] = content
    }
  }
  for (const expected of EXPECTED_TS_FILES) {
    if (!mergedFiles[expected]) throw Error(`Missing TypeScript mutation results for ${expected}`)
  }
  const merged = { ...base, files: mergedFiles }
  mkdirSync(resolve(outFile, '..'), { recursive: true })
  writeFileSync(outFile, JSON.stringify(merged, null, 2) + '\n')
  return { shards: files.length, counts: countTsMutants(mergedFiles), fileCount: Object.keys(mergedFiles).length }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const rustResult = mergeRustMutations('target/mutation-shards/rust', 'dist/quality/mutation/rust')
  const tsResult = mergeTsMutations('target/mutation-shards/ts', 'dist/quality/mutation/ts-mutation.json')
  const gates = [
    ['Rust', rustResult.summary],
    ['TypeScript', tsResult.counts],
  ]
  const lines = [
    '## Mutation testing summary',
    '',
    ...gates.map(([language, result]) =>
      `- **${language}** minimum ${result.minScorePercent}% — **${result.passed ? 'PASS' : 'FAIL'}**`),
    '',
    `- **Rust contracts** (${rustResult.shards} shards): **${rustResult.summary.scorePercent.toFixed(2)}%** (${rustResult.summary.caught}/${rustResult.summary.tested} caught; ${rustResult.summary.missed} missed, ${rustResult.summary.timeout} timeout, ${rustResult.summary.unviable} unviable)`,
    `- **TypeScript critical modules** (${tsResult.shards} shards, ${tsResult.fileCount} files): **${tsResult.counts.scorePercent.toFixed(2)}%** (${tsResult.counts.detected}/${tsResult.counts.totalValid} detected; ${tsResult.counts.killed} killed, ${tsResult.counts.timeout} timeout, ${tsResult.counts.survived} survived, ${tsResult.counts.noCoverage} no coverage)`,
    '',
  ]
  const text = lines.join('\n')
  writeFileSync('dist/quality/mutation/summary.md', text)
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, text, { flag: 'a' })
  }
  for (const [language, result] of gates) {
    if (!result.passed) {
      console.error(`${language} mutation score failed the ${result.minScorePercent}% minimum (checked before rounding).`)
      process.exitCode = 1
    }
  }
}
