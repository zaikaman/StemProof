import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { inspect } from '../../sdk/browser.ts'

function file(path: string) {
  return new File([readFileSync(path)], path.split('/').at(-1)!)
}

test('inspects a passing master and a detached backup', async () => {
  const report = await inspect(
    file('fixtures/masters/a.wav'),
    file('fixtures/briefs/a.json'),
    file('fixtures/trust/policy.json'),
    file('fixtures/trust/validators.toml'),
  )
  expect(report.overall).toBe('pass')

  const backup = await inspect(
    file('fixtures/masters/stripped.wav'),
    file('fixtures/briefs/a.json'),
    file('fixtures/trust/policy.json'),
    file('fixtures/trust/validators.toml'),
    file('fixtures/masters/a.stpf'),
  )
  expect(backup.overall).toBe('pass')
  expect(backup.context.backupUsed).toBe(true)
})

test('reports a campaign mismatch and damaged audio', async () => {
  const mismatch = await inspect(
    file('fixtures/masters/a.wav'),
    file('fixtures/briefs/b.json'),
    file('fixtures/trust/policy.json'),
    file('fixtures/trust/validators.toml'),
  )
  expect(mismatch.overall).toBe('fail')

  const damaged = await inspect(
    new File(['bad'], 'bad.wav'),
    file('fixtures/briefs/a.json'),
    file('fixtures/trust/policy.json'),
    file('fixtures/trust/validators.toml'),
  )
  expect(damaged.overall).toBe('fail')
})
