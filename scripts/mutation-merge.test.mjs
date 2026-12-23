import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import stryker from '../stryker.config.mjs'

function runMerge(t, caught, killed, total = 20) {
  const cwd = mkdtempSync(join(tmpdir(), 'mutation-merge-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const shards = join(cwd, 'target/mutation-shards')
  const packages = ['stemproof-checkout', 'stemproof-arrangement-checkout']
  for (const [index, pkg] of packages.entries()) {
    const dir = join(shards, 'rust', pkg, 'mutants.out')
    mkdirSync(dir, { recursive: true })
    const outcomes = Array.from({ length: total / 2 }, (_, i) => ({
      scenario: { Mutant: { package: pkg, span: { start: { line: i + 1 } } } },
      summary: i * 2 + index < caught ? 'CaughtMutant' : 'Timeout',
    }))
    writeFileSync(join(dir, 'outcomes.json'), JSON.stringify({ outcomes }))
  }
  const files = Object.fromEntries(stryker.mutate.map(name => [name, { mutants: [] }]))
  for (let i = 0; i < total; i++) {
    files[stryker.mutate[i % stryker.mutate.length]].mutants.push({ status: i < killed ? 'Killed' : 'NoCoverage' })
  }
  mkdirSync(join(shards, 'ts'))
  writeFileSync(join(shards, 'ts/report.json'), JSON.stringify({ files }))
  const summary = join(cwd, 'summary.md')
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, 'mutation-merge.mjs')], {
    cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
  })
  assert.match(readFileSync(summary, 'utf8'), /Rust.*95%[\s\S]*TypeScript.*90%/)
  for (const file of ['rust/summary.json', 'ts-mutation.json']) {
    JSON.parse(readFileSync(join(cwd, 'dist/quality/mutation', file), 'utf8'))
  }
  return result
}

test('accepts both exact minimums after merging shards', t => {
  const result = runMerge(t, 19, 18)
  assert.equal(result.status, 0, result.stderr)
})

test('fails Rust independently even when 94.996% displays as 95%', t => {
  const result = runMerge(t, 23749, 25000, 25000)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Rust mutation score failed/)
})

test('fails TypeScript independently for uncovered mutants', t => {
  const result = runMerge(t, 20, 17)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /TypeScript mutation score failed/)
})
