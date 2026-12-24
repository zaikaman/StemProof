import { hash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const coverageRequest = createRequire(createRequire(import.meta.url).resolve('@vitest/coverage-v8'))
const { convert } = await import(pathToFileURL(coverageRequest.resolve('ast-v8-to-istanbul')).href)
const { mergeScriptCovs } = await import(pathToFileURL(coverageRequest.resolve('@bcoe/v8-coverage')).href)
const libCoverage = await import(pathToFileURL(coverageRequest.resolve('@vitest/istanbul-lib-coverage')).href)
const { parseAstAsync } = await import('vite')

const APP_SOURCE = /(?:^|\/)((?:apps|packages|sdk)\/.+)$/
const NAMED_APP_SOURCE = /(?:^|\/)((?:studio|verifier|workspace-service|receipt-service)\/src\/[^?]+)$/
const APP_SRC_SOURCE = /(?:^|\/)(src\/.+)$/
const unitFile = resolve(root, 'coverage/unit/coverage-final.json')
const unitSummaryFile = resolve(root, 'coverage/unit/coverage-summary.json')
const unitShardsDir = resolve(root, 'coverage/unit-shards')
const browserRoot = resolve(root, 'target/browser-coverage')
const rawDir = resolve(browserRoot, 'raw')
const scriptsDir = resolve(browserRoot, 'scripts')
const outputDir = resolve(root, 'coverage')

const relativePath = (file) => relative(root, file).replaceAll('\\', '/')
function inScope(file) {
  const rel = relativePath(file)
  if (!/^(?:apps\/[^/]+\/src|packages\/[^/]+\/src|sdk)\//.test(rel)) return false
  if (/\.(test|spec)\./.test(rel)) return false
  if (/(?:^|\/)(?:dist|node_modules)\/|\.d\.ts$|\/migrations\//.test(rel)) return false
  if (rel === 'sdk/index.js') return false
  return /\.(?:ts|tsx|mjs)$/.test(rel)
}
function normalizeFile(file) {
  return file.replaceAll('\\', '/')
}
function decodeInlineMap(source) {
  const marker = source.lastIndexOf('sourceMappingURL=')
  if (marker < 0) return undefined
  const raw = source.slice(marker + 'sourceMappingURL='.length).trim()
  if (!raw.startsWith('data:')) return undefined
  const encoded = raw.slice(raw.indexOf(',') + 1)
  return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
}
function normalizeSource(source, url) {
  if (typeof source !== 'string') return source
  const clean = source.replaceAll('\\', '/')
  if (clean.includes('node_modules/')) return source
  const direct = clean.match(APP_SOURCE)
  if (direct) return resolve(root, direct[1]).replaceAll('\\', '/').replace(/\?.*$/, '')
  const named = clean.match(NAMED_APP_SOURCE)
  if (named) return resolve(root, 'apps', named[1]).replaceAll('\\', '/')
  const relativeSrc = clean.match(APP_SRC_SOURCE)
  if (relativeSrc) {
    const rel = relativeSrc[1].split('?')[0]
    const preferred = /(?:studio-offline\.html|\/entry\.js$)/.test(url) ? 'studio' : 'verifier'
    for (const app of [preferred, preferred === 'studio' ? 'verifier' : 'studio']) {
      const candidate = resolve(root, 'apps', app, rel)
      if (existsSync(candidate)) return candidate.replaceAll('\\', '/').replace(/\?.*$/, '')
    }
  }
  return source
}
function normalizeMap(map, url) {
  map.sources = (map.sources ?? []).map(source => normalizeSource(source, url))
  return map
}

const metric = (value) => ({
  total: value.total,
  covered: value.covered,
  skipped: value.skipped ?? 0,
  pct: value.pct,
})
const perFile = {
  'apps/studio/src/orders/money.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
  'apps/studio/src/dashboard/payouts.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
  'apps/studio/src/recut/cut.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
  'apps/studio/src/catalog/brief.ts': { lines: 90, statements: 90, branches: 90, functions: 100 },
  'apps/studio/src/catalog/compatibility.ts': { lines: 95, statements: 90, branches: 85, functions: 100 },
  'apps/studio/src/catalog/editions.ts': { lines: 95, statements: 90, branches: 95, functions: 90 },
  'apps/studio/src/recut/open.ts': { lines: 100, statements: 95, branches: 95, functions: 100 },
}
const ratio = (row) => row.total ? row.covered / row.total : 1
function buildSummary(map) {
  const fileList = map.files().filter(inScope).sort()
  const out = {}
  let total = null
  for (const file of fileList) {
    const fileSummary = map.fileCoverageFor(file).toSummary()
    const row = {
      lines: metric(fileSummary.lines),
      functions: metric(fileSummary.functions),
      statements: metric(fileSummary.statements),
      branches: metric(fileSummary.branches),
    }
    out[file] = row
    if (!total) {
      total = {
        lines: { ...row.lines },
        statements: { ...row.statements },
        functions: { ...row.functions },
        branches: { ...row.branches },
        branchesTrue: { total: 0, covered: 0, skipped: 0, pct: 100 },
      }
    } else {
      for (const key of ['lines', 'statements', 'functions', 'branches']) {
        total[key].total += row[key].total
        total[key].covered += row[key].covered
        total[key].skipped += row[key].skipped
      }
    }
  }
  if (!total) {
    total = {
      lines: { total: 0, covered: 0, skipped: 0, pct: 0 },
      statements: { total: 0, covered: 0, skipped: 0, pct: 0 },
      functions: { total: 0, covered: 0, skipped: 0, pct: 0 },
      branches: { total: 0, covered: 0, skipped: 0, pct: 0 },
      branchesTrue: { total: 0, covered: 0, skipped: 0, pct: 100 },
    }
  } else {
    for (const key of ['lines', 'statements', 'functions', 'branches']) {
      total[key].pct = total[key].total ? Math.round((10000 * total[key].covered) / total[key].total) / 100 : 0
    }
  }
  out.total = total
  return { files: fileList, summary: out, total }
}
function checkThresholds(label, summary, total, globals) {
  const issues = []
  for (const [key, minimum] of Object.entries(globals)) {
    if (ratio(total[key]) * 100 < minimum) issues.push(`${label} global ${key}: ${total[key].pct}% is below ${minimum}%`)
  }
  for (const [file, limits] of Object.entries(perFile)) {
    const row = summary[normalizeFile(resolve(root, file))]
    if (!row) {
      issues.push(`${label} ${file}: missing from coverage report`)
      continue
    }
    for (const [key, minimum] of Object.entries(limits)) {
      if (ratio(row[key]) * 100 < minimum) issues.push(`${label} ${file} ${key}: ${row[key].pct}% is below ${minimum}%`)
    }
  }
  return issues
}
function normalizeUnitMap(raw) {
  const out = {}
  for (const [key, data] of Object.entries(raw)) {
    const normalized = normalizeFile(data.path ?? key)
    out[normalized] = { ...data, path: normalized }
  }
  return out
}

const merged = libCoverage.createCoverageMap({})
const unitShardFiles = []
if (existsSync(unitShardsDir)) {
  for (const entry of readdirSync(unitShardsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      const candidate = resolve(unitShardsDir, entry.name, 'coverage-final.json')
      if (existsSync(candidate)) unitShardFiles.push(candidate)
    } else if (entry.name.endsWith('.json') && entry.name !== 'coverage-summary.json') {
      unitShardFiles.push(resolve(unitShardsDir, entry.name))
    }
  }
}
const unitFailures = []
if (unitShardFiles.length > 0) {
  for (const file of unitShardFiles) {
    merged.merge(normalizeUnitMap(JSON.parse(readFileSync(file, 'utf8'))))
  }
  mkdirSync(resolve(root, 'coverage/unit'), { recursive: true })
  const unitBuilt = buildSummary(merged)
  writeFileSync(unitFile, JSON.stringify(merged.toJSON()))
  writeFileSync(unitSummaryFile, JSON.stringify(unitBuilt.summary, null, 2) + '\n')
  console.log(`Merged ${unitShardFiles.length} unit coverage shards (${unitBuilt.files.length} files): Statements ${unitBuilt.total.statements.pct}%, Branches ${unitBuilt.total.branches.pct}%, Functions ${unitBuilt.total.functions.pct}%, Lines ${unitBuilt.total.lines.pct}%`)
  unitFailures.push(...checkThresholds('unit', unitBuilt.summary, unitBuilt.total, { lines: 80, statements: 78, branches: 69, functions: 78 }))
} else {
  merged.merge(normalizeUnitMap(JSON.parse(readFileSync(unitFile, 'utf8'))))
}

const byScript = new Map()
if (existsSync(rawDir)) {
  for (const file of readdirSync(rawDir)) {
    const entries = JSON.parse(readFileSync(resolve(rawDir, file), 'utf8'))
    for (const entry of entries) {
      // Share source bytes without combining coverage from distinct page URLs.
      const group = entry.key + ':' + entry.url
      const list = byScript.get(group) ?? []
      list.push({ scriptId: entry.key, url: entry.url, functions: entry.functions })
      byScript.set(group, list)
    }
  }
}
const browserByFile = new Map()
let convertedScripts = 0
for (const scripts of byScript.values()) {
  const { scriptId: key, url: scriptUrl } = scripts[0]
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid browser script key')
  const source = readFileSync(resolve(scriptsDir, key + '.js'), 'utf8')
  if (hash('sha256', source) !== key) throw Error('Browser script content mismatch for ' + scriptUrl)
  const map = decodeInlineMap(source)
  if (!map) {
    console.warn('Missing inline source map for ' + scriptUrl)
    continue
  }
  normalizeMap(map, scriptUrl)
  const coverage = mergeScriptCovs(scripts)
  const url = scriptUrl.startsWith('file:')
    ? scriptUrl
    : pathToFileURL(resolve(root, 'dist/browser-script.js')).href
  const converted = await convert({
    code: source,
    ast: parseAstAsync(source),
    coverage: { url, functions: coverage.functions },
    sourceMap: map,
  })
  for (const [file, data] of Object.entries(converted)) {
    if (!inScope(file)) continue
    const normalized = normalizeFile(file)
    const list = browserByFile.get(normalized) ?? []
    list.push(data)
    browserByFile.set(normalized, list)
  }
  convertedScripts++
}

// Project browser hits onto the unit map's canonical statements, functions and branches.
// The browser build and Vitest can attribute slightly different end columns to the same
// source span, so raw Istanbul merge would duplicate entries instead of adding hits.
const projection = { functionsExact: 0, functionsLine: 0, branchesExact: 0 }
for (const [file, covers] of browserByFile) {
  if (!merged.data[file]) continue
  const target = merged.fileCoverageFor(file).data
  const lines = new Set()
  const functionLocations = new Set()
  const functionLines = new Set()
  const branchLocations = new Set()
  for (const cover of covers) {
    for (const [id, count] of Object.entries(cover.s ?? {})) {
      if (count > 0 && cover.statementMap?.[id]) lines.add(cover.statementMap[id].start.line)
    }
    for (const [id, count] of Object.entries(cover.f ?? {})) {
      const loc = cover.fnMap?.[id]?.loc
      if (count > 0 && loc) {
        functionLocations.add(loc.start.line + ':' + loc.start.column)
        functionLines.add(loc.start.line)
      }
    }
    for (const [id, counts] of Object.entries(cover.b ?? {})) {
      const branch = cover.branchMap?.[id]
      if (!branch || !Array.isArray(counts)) continue
      const locations = branch.locations?.length ? branch.locations : [branch.loc]
      counts.forEach((count, arm) => {
        if (count > 0 && locations[arm]) branchLocations.add(locations[arm].start.line + ':' + locations[arm].start.column)
      })
    }
  }
  for (const [id, loc] of Object.entries(target.statementMap ?? {})) {
    if (target.s[id] === 0 && lines.has(loc.start.line)) target.s[id] = 1
  }
  for (const [id, fn] of Object.entries(target.fnMap ?? {})) {
    if (target.f[id] !== 0) continue
    const loc = fn.loc
    if (!loc) continue
    if (functionLocations.has(loc.start.line + ':' + loc.start.column)) {
      target.f[id] = 1
      projection.functionsExact++
    } else if (functionLines.has(loc.start.line)) {
      target.f[id] = 1
      projection.functionsLine++
    }
  }
  for (const [id, branch] of Object.entries(target.branchMap ?? {})) {
    const counts = target.b[id]
    if (!Array.isArray(counts)) continue
    const locations = branch.locations?.length ? branch.locations : [branch.loc]
    target.b[id] = counts.map((count, arm) => {
      if (count > 0) return count
      const loc = locations[arm]
      if (loc && branchLocations.has(loc.start.line + ':' + loc.start.column)) {
        projection.branchesExact++
        return 1
      }
      return count
    })
  }
}

const { files, summary, total } = buildSummary(merged)
mkdirSync(outputDir, { recursive: true })
writeFileSync(resolve(outputDir, 'coverage-summary.json'), JSON.stringify(summary, null, 2) + '\n')
writeFileSync(resolve(outputDir, 'coverage-merged.json'), JSON.stringify(merged.toJSON()))

const globalThresholds = { lines: 90, branches: 85, functions: 95, statements: 90 }
const failures = [...unitFailures, ...checkThresholds('merged', summary, total, globalThresholds)]
console.log(`Merged ${files.length} files with ${convertedScripts} browser scripts (projected ${projection.functionsExact} exact and ${projection.functionsLine} line functions, ${projection.branchesExact} branches).`)
console.log(`Statements ${total.statements.pct}% (${total.statements.covered}/${total.statements.total})`)
console.log(`Branches ${total.branches.pct}% (${total.branches.covered}/${total.branches.total})`)
console.log(`Functions ${total.functions.pct}% (${total.functions.covered}/${total.functions.total})`)
console.log(`Lines ${total.lines.pct}% (${total.lines.covered}/${total.lines.total})`)
if (failures.length) {
  for (const failure of failures) console.error('ERROR: ' + failure)
  process.exitCode = 1
}
