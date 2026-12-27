import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { inspect, inspectVector } from '../../sdk/browser.ts'

function file(path: string) {
  return new File([readFileSync(path)], path.split('/').at(-1)!)
}

test('the browser adapter and worker return only the verdict and reasons for each bundled example', async () => {
  const module = new WebAssembly.Module(readFileSync('generated/stemproof_bg.wasm'))
  const postMessage = vi.fn()
  vi.stubGlobal('self', { postMessage })
  try {
    await import('../../apps/verifier/src/vectorWorker')
    for (const [selected, overall, reasons] of [
      ['grant', 'pass', ['PQ_MATCH']],
      ['treasury', 'pass', ['ASSET_MATCH', 'MUXED_PAYEE_MATCH']],
      ['delegate', 'pass', ['DELEGATION_VALID']],
      ['sealed', 'unknown', ['VIEW_KEY_MISSING']],
      ['opened', 'pass', ['CONFIDENTIAL_MATCH']],
      ['wrong-key', 'fail', ['CONFIDENTIAL_MISMATCH']],
      ['compliance', 'pass', ['ZK_PROOF_MATCH']],
      ['wrong-brief', 'fail', ['ZK_INPUT_MISMATCH']],
    ] as const) {
      const expected = { overall, reasons }
      expect(inspectVector(selected)).toEqual(expected)
      self.onmessage!(new MessageEvent('message', { data: { selected, module } }))
      expect(postMessage.mock.calls).toEqual([[expected]])
      postMessage.mockClear()
    }
    expect(() => self.onmessage!(new MessageEvent('message', { data: { selected: 'invalid', module } }))).toThrow(RangeError)
    expect(postMessage).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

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
