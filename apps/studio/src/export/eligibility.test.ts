import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, review } from '@stemproof/generated/stemproof.js'
import { write } from './validate'
import { rights, eligibility, isolatedSource } from './eligibility'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const read = (path: string) => readFileSync('fixtures/' + path)
const policy = read('trust/policy.json'),
  validators = read('trust/validators.toml'),
  brief = read('briefs/a.json')
const { manifest } = JSON.parse(review(read('masters/a.wav'), undefined, brief, policy, validators))
const sources = ['drums', 'bass', 'keys'].map((part) => read('audio/' + part + '.wav').subarray(44))
const input = { manifest, sources, brief, policy, validators, proof: read('receipts/a/proof.json') }
const frames = sources.map((s) => s.length / 2)
test.each([
  [127, true, true],
  [125, true, false],
  [126, false, false],
  [124, false, false],
  [255, false, false],
] as const)('rights alone, one grant with flags %i', (flags, clean, raw) => {
  const m = structuredClone(manifest)
  m.privateTerms[1].flags = flags
  const result = rights(m, frames)
  expect([result.listening, result.private, result.backup]).toEqual([clean, raw, raw])
  if (!raw) expect(result.blockers.some((f) => f.target === 'slot:1')).toBe(true)
})
test('rights never substitute for verified evidence', () => {
  expect(eligibility(input)).toMatchObject({ listening: true, private: true, backup: true })
  const other = Buffer.from(JSON.stringify({ ...JSON.parse(brief.toString()), recipientId: '0'.repeat(64) }))
  expect(eligibility({ ...input, brief: other })).toMatchObject({
    listening: true,
    private: false,
    backup: false,
  })
  const denied = { listening: false, private: false, backup: false }
  expect(eligibility({ ...input, proof: read('receipts/b/proof.json') })).toMatchObject(denied)
  for (const patch of [{ agreement: 'Changed' }, { recipientId: '0'.repeat(64) }, { flags: 255 }]) {
    const m = structuredClone(manifest)
    Object.assign(m.privateTerms[2], patch)
    expect(eligibility({ ...input, manifest: m })).toMatchObject(denied)
  }
  const m = structuredClone(manifest)
  m.privateTerms[0].flags = 123
  m.edition.recipe = m.edition.recipe.slice(0, 12) + '00000001' + m.edition.recipe.slice(20)
  expect(rights(m, frames).listening).toBe(false)
  expect(eligibility({ ...input, manifest: m })).toMatchObject(denied)
})

test('the writers independently reject missing handoff and changes after inspection', () => {
  const other = Buffer.from(JSON.stringify({ ...JSON.parse(brief.toString()), recipientId: '0'.repeat(64) }))
  for (const mode of ['private', 'backup'] as const)
    expect(() => write({ ...input, brief: other }, mode)).toThrow()
  expect(eligibility(input).listening).toBe(true)
  const altered = sources.map((s) => Buffer.from(s))
  altered[1]![0] = altered[1]![0]! ^ 1
  for (const mode of ['listening', 'private', 'backup'] as const) {
    expect(() => write({ ...input, sources: altered }, mode)).toThrow()
  }
})

test('a clean container still leaks a solo, including when the other recordings are silent', () => {
  expect(isolatedSource(input)).toBe(false)
  const silent = sources.map((s, i) => (i === 1 ? s : Buffer.alloc(s.length)))
  expect(isolatedSource({ ...input, sources: silent })).toBe(true)
})
