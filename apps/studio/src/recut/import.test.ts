import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { inspect, openOriginal } from './open'
import { prepareRecut } from './session'
import { checkRecut } from './permissions'
import { saveRecut } from './save'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const file = (name: string) => new Uint8Array(readFileSync('fixtures/' + name))
const original = {
  wav: file('masters/a.wav'), brief: file('briefs/a.json'),
  policy: file('trust/policy.json'), validators: file('trust/validators.toml'),
}
const backup = file('masters/a.stpf')
const stripped = { ...original, wav: file('masters/stripped.wav') }

test('private and restored sessions preserve identical signed inputs and cannot deliver an unsigned edit', () => {
  const parent = openOriginal(original)
  const restored = openOriginal({ ...stripped, backup })
  expect(restored.context.editionDigest).toBe(parent.context.editionDigest)
  const next = prepareRecut(parent, 0)
  expect(next.digest).toBe(prepareRecut(restored, 0).digest)
  expect(next.digest).not.toBe(parent.context.editionDigest)
  expect(next.input.manifest.edition.recipe.startsWith('0101')).toBe(true)
  expect(next.input.manifest.privateTerms).toEqual(parent.input.manifest.privateTerms)
  expect(next.input.manifest.purchase).toEqual(parent.input.manifest.purchase)
  expect(Buffer.from(next.input.proof).equals(file('receipts/a/proof.json'))).toBe(true)
  expect(next.decision.readyToSign).toBe(true)
  expect(() => saveRecut(parent, next, next.input.manifest.edition.signature)).toThrow()
  next.input.manifest.edition.recipe = parent.input.manifest.edition.recipe
  expect(() => checkRecut(parent, next)).toThrow()
  const swapped = prepareRecut(parent, 0)
  swapped.input.proof = file('receipts/b/proof.json')
  expect(() => checkRecut(parent, swapped)).toThrow()
  expect(Buffer.from(original.wav).equals(file('masters/a.wav'))).toBe(true)
})

test('an exact signed replay can be reassembled, but a changed parent or selection cannot', () => {
  const parent = openOriginal(structuredClone(original))
  const draft = prepareRecut(parent, 0)
  const wav = file('masters/recut.wav')
  const { manifest } = inspect({ ...original, wav }).input
  const signature = manifest.edition.signature
  const saved = saveRecut(parent, draft, signature)
  expect(Buffer.from(saved.private).equals(wav)).toBe(true)
  expect(saved.backup.length).toBeGreaterThan(0)
  expect(saved.listening.length).toBe(44 + 288000 * 4)
  expect(() => saveRecut(parent, prepareRecut(parent, 1), signature)).toThrow()
  parent.files.wav[45] = parent.files.wav[45]! ^ 1
  expect(() => saveRecut(parent, draft, signature)).toThrow()
})

test('incomplete or contradictory evidence never opens for editing', () => {
  const misbound = backup.slice()
  const start = 14 + new DataView(backup.buffer).getUint32(6, true)
  misbound[start] = misbound[start]! ^ 1
  const unsigned = backup.slice()
  const end = start - 4
  const signature = Buffer.from(unsigned).lastIndexOf('"signature":"', end) + 13
  unsigned.fill(48, signature, signature + 128)
  expect(() => openOriginal(stripped)).toThrow(/EVIDENCE_MISSING/)
  expect(() => openOriginal({ ...stripped, backup: unsigned })).toThrow(/BAD_EDITION_SIGNATURE/)
  expect(() => openOriginal({ ...stripped, backup: misbound })).toThrow(/SOURCE_MISMATCH/)
  expect(() => openOriginal({ ...original, validators: new Uint8Array() })).toThrow(/settlement/)
  expect(() => openOriginal({ ...original, wav: file('tampered/receipt.wav') })).toThrow(/settlement/)
  expect(() => openOriginal({ ...original, wav: file('masters/recut.wav') })).toThrow(/original/i)
})
