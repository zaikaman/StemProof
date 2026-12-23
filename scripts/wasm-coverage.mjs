import { hash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const wasmCheck = 'WASM export coverage'
export const wasmSummary = 'coverage/wasm-coverage-summary.json'

function summarize(sha256, names, hits) {
  const called = new Set(hits)
  if (!/^[a-f0-9]{64}$/.test(sha256) || !names.length || new Set(names).size !== names.length ||
      names.some(name => typeof name !== 'string' || !name || name.startsWith('__')) ||
      hits.some(name => !names.includes(name))) throw Error('Invalid WASM export evidence')
  const covered = names.filter(name => called.has(name))
  const uncovered = names.filter(name => !called.has(name))
  return { sha256, covered, uncovered, total: names.length, percent: 100 * covered.length / names.length }
}

export function mergeWasm(shards) {
  if (!shards.length || shards.some(shard => !Array.isArray(shard.covered) || !shard.covered.length ||
      !Array.isArray(shard.uncovered))) throw Error('Missing WASM export evidence')
  const first = shards[0]
  const names = [...first.covered, ...first.uncovered].sort()
  for (const shard of shards) {
    const exports = [...shard.covered, ...shard.uncovered].sort()
    if (shard.sha256 !== first.sha256 || JSON.stringify(exports) !== JSON.stringify(names))
      throw Error('WASM shards used different binaries or exports')
  }
  return summarize(first.sha256, names, shards.flatMap(shard => shard.covered))
}

export function wasmResult(report) {
  const summary = report.covered.length + '/' + report.total + ' public exports called (' + report.percent.toFixed(2) + '%)'
  const complete = report.total > 0 && report.covered.length === report.total && !report.uncovered.length
  return { status: complete ? 'passed' : 'failed', summary: complete ? summary : summary + ' · Uncalled: ' + report.uncovered.join(', ') }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, output] = process.argv.slice(2)
  const binary = readFileSync('generated/stemproof_bg.wasm')
  const names = WebAssembly.Module.exports(new WebAssembly.Module(binary))
    .filter(e => e.kind === 'function' && !e.name.startsWith('__')).map(e => e.name).sort()
  const calls = readdirSync(directory).flatMap(file => JSON.parse(readFileSync(join(directory, file), 'utf8')))
  const report = summarize(hash('sha256', binary), names, calls)
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
  const result = wasmResult(report)
  console.log(wasmCheck, result.summary)
  // Individual CI projects cover different exports. Enforce the union in quality-assemble.
  if (!report.covered.length || (!process.argv.includes('--shard') && result.status !== 'passed')) process.exitCode = 1
}
