import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { selectedRustModules } from './mutation-merge.mjs'
import stryker from '../stryker.config.mjs'

function runMerge(t, caught, killed, total = 20, change) {
  const cwd = mkdtempSync(join(tmpdir(), 'mutation-merge-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const shards = join(cwd, 'target/mutation-shards')
  const ids = ['checkout-0', 'checkout-1', 'arrangement-0', 'arrangement-1', ...selectedRustModules.map(module => module.id)]
  for (const [index, id] of ids.entries()) {
    const module = selectedRustModules.find(entry => entry.id === id)
    const selected = Boolean(module)
    const pkg = module?.package ?? (index < 2 ? 'stemproof-checkout' : 'stemproof-arrangement-checkout')
    const dir = join(shards, 'rust', 'mutation-rust-' + id)
    const inventory = Array.from({ length: selected ? 5 : total / 4 }, (_, i) => ({
      package: pkg, file: module?.file ?? 'contracts/' + pkg + '/src/lib.rs',
      name: 'replace expression', replacement: 'true', span: { start: { line: i * 4 + index + 1, column: 1 } },
    }))
    const outcomes = [{ scenario: 'Baseline', summary: 'Success' }, ...inventory.map((Mutant, i) => ({
      scenario: { Mutant },
      summary: selected || i * 4 + index < caught ? 'CaughtMutant' : 'Timeout',
    }))]
    const meta = { packages: pkg, shard: selected ? '0/1' : index % 2 + '/2',
      privateOffers: pkg === 'stemproof-arrangement-checkout', total: inventory.length }
    if (change?.({ id, meta, inventory, outcomes }) === 'omit') continue
    mkdirSync(join(dir, 'mutants.out'), { recursive: true })
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(meta))
    writeFileSync(join(dir, 'mutants.out/mutants.json'), JSON.stringify(inventory))
    writeFileSync(join(dir, 'mutants.out/outcomes.json'), JSON.stringify({ outcomes }))
  }
  const files = Object.fromEntries(stryker.mutate.map(name => [name, { mutants: [] }]))
  for (let i = 0; i < total; i++) {
    files[stryker.mutate[i % stryker.mutate.length]].mutants.push({ status: i < killed ? 'Killed' : 'NoCoverage' })
  }
  mkdirSync(join(shards, 'ts'))
  change?.({ id: 'ts', files })
  writeFileSync(join(shards, 'ts/report.json'), JSON.stringify({ files }))
  const summary = join(cwd, 'summary.md')
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, 'mutation-merge.mjs')], {
    cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
  })
  if (change) return result
  assert.match(readFileSync(summary, 'utf8'), /Rust.*95%[\s\S]*TypeScript.*90%/)
  for (const file of ['rust/summary.json', 'rust/selected/summary.json', 'ts-mutation.json']) {
    JSON.parse(readFileSync(join(cwd, 'dist/quality/mutation', file), 'utf8'))
  }
  const selected = JSON.parse(readFileSync(join(cwd, 'dist/quality/mutation/rust/selected/summary.json'), 'utf8'))
  assert.equal(selected.modules.evidence.package, 'stemproof-package')
  assert.equal(selected.modules.evidence.file, 'crates/package/src/evidence.rs')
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

for (const [name, change, message] of [
  ['missing one half', () => 'omit', /Missing Rust shards/],
  ['empty inventory', ({ inventory }) => { inventory.length = 0 }, /Incomplete Rust shard/],
  ['missing outcome', ({ outcomes }) => outcomes.pop(), /Incomplete Rust shard/],
  ['wrong shard', ({ meta }) => { meta.shard = '1/2' }, /Incomplete Rust shard/],
  ['feature disabled', ({ meta }) => { meta.privateOffers = false }, /Incomplete Rust shard/],
  ['unknown status', ({ outcomes }) => { outcomes[1].summary = 'Unknown' }, /Unknown Rust mutation status/],
  ['duplicate outcome', ({ outcomes }) => { outcomes[2] = outcomes[1] }, /inventory mismatch/],
  ['duplicate inventory', ({ inventory }) => { inventory[1] = inventory[0] }, /Duplicate Rust mutant/],
  ['failed baseline', ({ outcomes }) => { outcomes[0].summary = 'Failure' }, /Incomplete Rust shard/],
]) {
  test('rejects ' + name, t => {
    const result = runMerge(t, 20, 20, 20, row => row.id === 'arrangement-0' && change(row))
    assert.equal(result.status, 1)
    assert.match(result.stderr, message)
  })
}

test('requires actual detections in every selected Rust module', t => {
  const result = runMerge(t, 20, 20, 20, row => {
    if (row.id === 'scope') for (const outcome of row.outcomes.slice(1)) outcome.summary = 'MissedMutant'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /No detected mutations in scope/)
})

test('rejects a mutant from the wrong module file', t => {
  const result = runMerge(t, 20, 20, 20, row => {
    if (row.id === 'scope') row.inventory[0].file = 'crates/verification/src/policy.rs'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Invalid Rust mutant/)
})

test('rejects a package mutant claimed by a verification module', t => {
  const result = runMerge(t, 20, 20, 20, row => {
    if (row.id === 'evidence') row.meta.packages = 'stemproof-verification'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Incomplete Rust shard evidence/)
})

test('contract detections cannot hide a selected module regression', t => {
  const result = runMerge(t, 20, 20, 20, row => {
    if (selectedRustModules.some(module => module.id === row.id)) {
      row.outcomes[1].summary = 'MissedMutant'
      row.outcomes[2].summary = 'Timeout'
    }
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Selected Rust modules mutation score failed/)
})

for (const [mutants, expected] of [
  [[], /Missing TypeScript mutation results/],
  [[{ status: 'Unknown' }], /Unknown TypeScript mutation status/],
  [[{ status: 'CompileError' }], /No scorable TypeScript mutations/],
]) {
  test('rejects a TypeScript module with ' + (mutants[0]?.status ?? 'no results'), t => {
    const result = runMerge(t, 20, 20, 20, row => {
      if (row.id === 'ts') row.files[stryker.mutate[0]].mutants = mutants
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, expected)
  })
}
