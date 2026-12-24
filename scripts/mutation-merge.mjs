import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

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

export const selectedRustModules = [
  { id: 'scope', package: 'stemproof-verification', file: 'crates/verification/src/scope.rs' },
  { id: 'campaign', package: 'stemproof-verification', file: 'crates/verification/src/campaign.rs' },
  { id: 'permissions', package: 'stemproof-verification', file: 'crates/verification/src/permissions.rs' },
  { id: 'settlement', package: 'stemproof-verification', file: 'crates/verification/src/settlement.rs' },
  { id: 'transfers', package: 'stemproof-verification', file: 'crates/verification/src/transfers.rs' },
  { id: 'policy', package: 'stemproof-verification', file: 'crates/verification/src/policy.rs' },
  { id: 'agreements', package: 'stemproof-verification', file: 'crates/verification/src/agreements.rs' },
  { id: 'identity', package: 'stemproof-verification', file: 'crates/verification/src/identity.rs' },
  { id: 'reproduce', package: 'stemproof-verification', file: 'crates/verification/src/reproduce.rs' },
  { id: 'evidence', package: 'stemproof-package', file: 'crates/package/src/evidence.rs' },
  { id: 'signatures', package: 'stemproof-package', file: 'crates/package/src/signatures.rs' },
  { id: 'digest', package: 'stemproof-package', file: 'crates/package/src/digest.rs' },
  { id: 'render', package: 'stemproof-audio', file: 'crates/audio/src/render.rs' },
  { id: 'recipe', package: 'stemproof-audio', file: 'crates/audio/src/recipe.rs' },
]
const rustShards = new Map([
  ['checkout-0', { package: 'stemproof-checkout', shard: '0/2' }],
  ['checkout-1', { package: 'stemproof-checkout', shard: '1/2' }],
  ['arrangement-0', { package: 'stemproof-arrangement-checkout', shard: '0/4' }],
  ['arrangement-1', { package: 'stemproof-arrangement-checkout', shard: '1/4' }],
  ['arrangement-2', { package: 'stemproof-arrangement-checkout', shard: '2/4' }],
  ['arrangement-3', { package: 'stemproof-arrangement-checkout', shard: '3/4' }],
  ...selectedRustModules.flatMap(({ id, package: pkg, file }) => {
    const count = ['policy', 'permissions'].includes(id) ? 2 : 1
    return Array.from({ length: count }, (_, index) => [
      count === 1 ? id : id + '-' + index,
      { package: pkg, shard: index + '/' + count, file, moduleId: id },
    ])
  }),
])

function findFiles(dir, predicate, results = []) {
  if (!existsSync(dir)) return results
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) findFiles(full, predicate, results)
    else if (predicate(full)) results.push(full)
  }
  return results.sort()
}

function mutantKey(m, pkg, module) {
  if (m?.package !== pkg || !m.file || !m.name || typeof m.replacement !== 'string' ||
      !Number.isSafeInteger(m.span?.start?.line) || !Number.isSafeInteger(m.span.start.column) ||
      (module && m.file !== module)) {
    throw Error('Invalid Rust mutant for ' + pkg)
  }
  return JSON.stringify([pkg, m.file, m.span.start.line, m.span.start.column, m.name, m.replacement])
}

function readShard(dir, id, seen) {
  const { package: pkg, shard, file } = rustShards.get(id)
  const read = file => JSON.parse(readFileSync(join(dir, file), 'utf8'))
  const meta = read('summary.json')
  const inventory = read('mutants.out/mutants.json')
  const { outcomes } = read('mutants.out/outcomes.json')
  if (meta.packages !== pkg || meta.shard !== shard ||
      meta.privateOffers !== (pkg === 'stemproof-arrangement-checkout') ||
      !Array.isArray(inventory) || !inventory.length || inventory.length !== meta.total ||
      !Array.isArray(outcomes) || outcomes.length !== inventory.length + 1 ||
      outcomes[0]?.scenario !== 'Baseline' || outcomes[0].summary !== 'Success') {
    throw Error('Incomplete Rust shard ' + id)
  }
  const pending = new Set()
  for (const mutant of inventory) {
    const key = mutantKey(mutant, pkg, file)
    if (seen.has(key)) throw Error('Duplicate Rust mutant ' + key)
    seen.add(key)
    pending.add(key)
  }
  const results = outcomes.slice(1)
  for (const outcome of results) {
    if (!['CaughtMutant', 'MissedMutant', 'Timeout', 'Unviable'].includes(outcome.summary))
      throw Error('Unknown Rust mutation status in ' + id)
    if (!pending.delete(mutantKey(outcome.scenario?.Mutant, pkg, file)))
      throw Error('Rust mutation inventory mismatch in ' + id)
  }
  return results
}

export function mergeRustMutations(rustShardsDir, outDir) {
  const files = findFiles(rustShardsDir, p => basename(p) === 'outcomes.json')
  const missing = new Set(rustShards.keys())
  const seen = new Set()
  const contracts = []
  const selected = {}
  for (const file of files) {
    const dir = dirname(dirname(file))
    const id = basename(dir).replace(/^mutation-rust-/, '')
    if (!missing.delete(id)) throw Error('Unexpected Rust shard ' + id)
    const results = readShard(dir, id, seen)
    const entry = rustShards.get(id)
    if (entry.moduleId) {
      selected[entry.moduleId] ??= []
      selected[entry.moduleId].push(...results)
    } else contracts.push(...results)
  }
  if (missing.size) throw Error('Missing Rust shards: ' + [...missing].join(', '))
  const modules = {}
  for (const module of selectedRustModules) {
    const results = selected[module.id]
    const caught = results.filter(o => o.summary === 'CaughtMutant').length
    const tested = results.filter(o => o.summary !== 'Unviable').length
    if (!caught) throw Error('No detected mutations in ' + module.id)
    modules[module.id] = { caught, tested, package: module.package, file: module.file }
  }
  const verification = summarize(Object.values(selected).flat(), join(outDir, 'selected'), modules)
  const contractShardCount = [...rustShards.values()].filter(entry => !entry.moduleId).length
  return { shards: contractShardCount, summary: summarize(contracts, outDir), verification }
}

function summarize(outcomes, outDir, modules) {
  let maxExit = 0
  const packages = [...new Set(outcomes.map(o => o.scenario.Mutant.package))].sort()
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
    ...mutationGate(caught, tested, modules ? 80 : 95),
    ...(modules && { modules }),
    exitCode: maxExit,
    missedMutants,
  }

  mkdirSync(join(outDir, 'mutants.out'), { recursive: true })
  writeFileSync(join(outDir, 'mutants.out', 'outcomes.json'), JSON.stringify({ total_mutants: total, outcomes }, null, 2) + '\n')
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  return summary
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
        default: throw Error('Unknown TypeScript mutation status ' + m.status)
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
  const mergedFiles = Object.create(null)
  const seenMutants = new Set()
  const tsMutantKey = (file, m) => {
    const start = m.location?.start
    const end = m.location?.end
    if (!Number.isSafeInteger(start?.line) || !Number.isSafeInteger(start?.column) ||
        !Number.isSafeInteger(end?.line) || !Number.isSafeInteger(end?.column) ||
        typeof m.mutatorName !== 'string' || typeof m.replacement !== 'string') {
      return null
    }
    return JSON.stringify([file, start.line, start.column, end.line, end.column, m.mutatorName, m.replacement])
  }
  for (const file of files) {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data.files || !Object.keys(data.files).length) throw Error(`Invalid Stryker report: ${file}`)
    if (!base) {
      base = { ...data }
      delete base.files
    }
    for (const [name, content] of Object.entries(data.files)) {
      const normalized = name.replaceAll('\\', '/')
      if (!EXPECTED_TS_FILES.includes(normalized)) throw Error('Unexpected TypeScript module ' + normalized)
      const mutants = content?.mutants
      if (!Array.isArray(mutants)) throw Error(`Invalid TypeScript mutation list for ${normalized}`)
      for (const m of mutants) {
        const key = tsMutantKey(normalized, m)
        if (key) {
          if (seenMutants.has(key)) throw Error(`Duplicate TypeScript mutant across shards: ${key}`)
          seenMutants.add(key)
        }
      }
      if (!mergedFiles[normalized]) {
        mergedFiles[normalized] = { ...content, mutants: [...mutants] }
      } else {
        if (typeof content.source === 'string' && typeof mergedFiles[normalized].source === 'string' &&
            content.source !== mergedFiles[normalized].source) {
          throw Error(`Mismatched TypeScript source across shards: ${normalized}`)
        }
        mergedFiles[normalized].mutants.push(...mutants)
      }
    }
  }
  for (const expected of EXPECTED_TS_FILES) {
    const mutants = mergedFiles[expected]?.mutants
    if (!Array.isArray(mutants) || !mutants.length) throw Error(`Missing TypeScript mutation results for ${expected}`)
    if (!countTsMutants({ [expected]: mergedFiles[expected] }).totalValid)
      throw Error('No scorable TypeScript mutations in ' + expected)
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
    ['Selected Rust modules', rustResult.verification],
    ['TypeScript', tsResult.counts],
  ]
  const lines = [
    '## Mutation testing summary',
    '',
    ...gates.map(([language, result]) =>
      `- **${language}** minimum ${result.minScorePercent}% — **${result.passed ? 'PASS' : 'FAIL'}**`),
    '',
    `- **Rust contracts** (${rustResult.shards} shards): **${rustResult.summary.scorePercent.toFixed(2)}%** (${rustResult.summary.caught}/${rustResult.summary.tested} caught; ${rustResult.summary.missed} missed, ${rustResult.summary.timeout} timeout, ${rustResult.summary.unviable} unviable)`,
    `- **Selected Rust modules** ${rustResult.verification.scorePercent.toFixed(2)}% (${rustResult.verification.missed} missed, ${rustResult.verification.timeout} timeout, ${rustResult.verification.unviable} unviable)`,
    ...Object.entries(rustResult.verification.modules).map(([name, counts]) =>
      '- **Selected Rust module · ' + name + ' (' + counts.package + ')** ' + counts.caught + '/' + counts.tested + ' caught'),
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
