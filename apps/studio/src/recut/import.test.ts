import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { describe, equalBytes, inspect, openOriginal } from './open'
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

function errorMessage(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('Expected the call to throw.')
}

test('incomplete or contradictory evidence never opens for editing', () => {
  const misbound = backup.slice()
  const start = 14 + new DataView(backup.buffer).getUint32(6, true)
  misbound[start] = misbound[start]! ^ 1
  expect(errorMessage(() => openOriginal({ ...stripped, backup: misbound }))).toBe('audio · drums · SOURCE_MISMATCH · source mismatch')
  expect(errorMessage(() => openOriginal(stripped))).toBe('structure · package · EVIDENCE_MISSING · evidence missing\naudio · package · UNAVAILABLE · unavailable\nrecognition · editor · UNAVAILABLE · unavailable\nsignatures · package · UNAVAILABLE · unavailable\nscope · package · UNAVAILABLE · unavailable\nsettlement · package · UNAVAILABLE · unavailable')
  expect(errorMessage(() => openOriginal({ ...original, validators: new Uint8Array() }))).toContain('settlement')
  expect(errorMessage(() => openOriginal({ ...original, wav: file('tampered/receipt.wav') }))).toBe('settlement · package · WRONG_ORDER · wrong order')
  expect(errorMessage(() => openOriginal({ ...original, wav: file('masters/recut.wav') }))).toBe('Choose the signed original WAV to make a recut.')
})

test('describe formats slot blockers and plain targets with exact separators', () => {
  const blocker = (target: string, reason: string, detail: string) => ({ target, reason, detail }) as Parameters<typeof describe>[0][number]
  expect(describe([])).toBe('')
  expect(describe([blocker('slot:0', 'R1', 'D1')])).toBe('drums · R1 · D1')
  expect(describe([blocker('slot:1', 'R2', 'D2'), blocker('slot:2', 'R3', 'D3')])).toBe(
    'bass · R2 · D2\nkeys · R3 · D3',
  )
  expect(describe([blocker('package', 'R4', 'D4')])).toBe('package · R4 · D4')
  expect(describe([blocker('editor', 'R5', 'D5')])).toBe('editor · R5 · D5')
}, 30000)

test('files exactly at the review limits reach the package parser', () => {
  expect(() => inspect({ ...original, wav: new Uint8Array(96 << 20) })).toThrow('BAD_RIFF')
  expect(() => inspect({ ...stripped, backup: new Uint8Array(60 << 20) })).toThrow('BAD_STPF')
})

test('inspect rejects each file that exceeds its review limit', () => {
  const limit = 'File exceeds review limits.'
  const sized = (length: number) => ({ length } as unknown as Uint8Array)
  expect(() => inspect({ ...original, wav: sized((96 << 20) + 1) })).toThrow(limit)
  expect(() => inspect({ ...original, backup: sized((60 << 20) + 1) })).toThrow(limit)
  expect(() => inspect({ ...original, brief: sized(131073) })).toThrow(limit)
  expect(() => inspect({ ...original, policy: sized(131073) })).toThrow(limit)
  expect(() => inspect({ ...original, validators: sized(131073) })).toThrow(limit)
  const pad = (bytes: Uint8Array) => {
    const out = new Uint8Array(131072)
    out.set(bytes)
    out.fill(0x20, bytes.length)
    return out
  }
  const rejectsLimit = (run: () => void) => {
    try {
      run()
    } catch (error) {
      expect(String(error)).not.toContain(limit)
    }
  }
  expect(() => inspect({ ...original, brief: pad(file('briefs/a.json')) })).not.toThrow()
  rejectsLimit(() => inspect({ ...original, policy: pad(file('trust/policy.json')) }))
  rejectsLimit(() => inspect({ ...original, validators: pad(file('trust/validators.toml')) }))
}, 30000)

test('unchanged rejects edits to every original file and reopen rejects signature failures', () => {
  for (const key of ['wav', 'brief', 'policy', 'validators'] as const) {
    const opened = openOriginal(structuredClone(original))
    opened.unchanged()
    opened.files[key][0] = opened.files[key][0]! ^ 1
    expect(() => opened.unchanged(), key).toThrow('Original files changed. Reopen the purchase.')
  }
  const longer = openOriginal(structuredClone(original))
  longer.files.wav = new Uint8Array(longer.files.wav.length + 1)
  expect(() => longer.unchanged()).toThrow('Original files changed. Reopen the purchase.')

  const restored = openOriginal({ ...structuredClone(stripped), backup: backup.slice() })
  restored.unchanged()
  restored.files.backup![0] = restored.files.backup![0]! ^ 1
  expect(() => restored.unchanged()).toThrow('Original files changed. Reopen the purchase.')
  const noBackup = openOriginal({ ...structuredClone(stripped), backup: backup.slice() })
  delete noBackup.files.backup
  expect(() => noBackup.unchanged()).toThrow('Original files changed. Reopen the purchase.')

  const unsigned = backup.slice()
  const start = 14 + new DataView(backup.buffer).getUint32(6, true)
  const signature = Buffer.from(unsigned).lastIndexOf('"signature":"', start - 4) + 13
  unsigned.fill(48, signature, signature + 128)
  expect(errorMessage(() => openOriginal({ ...stripped, backup: unsigned }))).toBe(
    'signatures · editor · BAD_EDITION_SIGNATURE · The editor signature does not verify. Request the unchanged signed edition.\nscope · package · INVALID_GRANT · Do not rely on this grant until its signed evidence is restored.',
  )
}, 30000)

test('equalBytes compares lengths and every byte position', () => {
  expect(equalBytes(new Uint8Array(), new Uint8Array())).toBe(true)
  expect(equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true)
  expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false)
  expect(equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2]))).toBe(false)
  expect(equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false)
  expect(equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([0, 2, 3]))).toBe(false)
  expect(equalBytes(new Uint8Array([0]), new Uint8Array([1]))).toBe(false)
}, 30000)
