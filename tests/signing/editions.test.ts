import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { arrangementInputs, importRecording as inspect, initSync, renderArrangement } from '@stemproof/generated/stemproof.js'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { arrangeEdition, formats, lengths, type Format } from '../../apps/studio/src/catalog/editions'
import { decodeMix, requiredEdits, editionBlockers } from '../../apps/studio/src/catalog/editions'
import catalog from '../../fixtures/arrangement-catalog.json'
import manifest from '../../fixtures/receipts/arrangement/manifest.json'

test('seven recuts render from licensed source slots with exact lengths and distinct PCM', async () => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const sources = await Promise.all(catalog.map(({ audio }) =>
    importRecording(new File([new Uint8Array(readFileSync('fixtures/' + audio))], audio))))
  const original = decodeMix(Buffer.from(manifest.edition.recipe, 'hex'))
  const frames = 48000 * 45
  const clips = [0, 15, 30].flatMap(seconds => original.clips.map(c => ({ ...c, start: c.start + seconds * 48000 })))
  const session = { ...original, clips, sources }
  const { packed, recipe } = pack(session)
  const mix = { ...session, frames, sources: sources.map(s => s.id) }
  const digest = (bytes: Uint8Array) => JSON.parse(inspect(renderArrangement(bytes, packed))).digest
  const fingerprints = new Set([digest(recipe)])
  for (const format of Object.keys(formats) as Format[]) {
    const bytes = arrangeEdition(mix, format, [0], 1, 3)
    expect(bytes[1]).toBe(1)
    expect(new DataView(bytes.buffer).getUint32(2)).toBe((lengths[format] ?? 45) * 48000)
    const { flags } = JSON.parse(arrangementInputs(bytes, packed))
    const decoded = { ...decodeMix(bytes), sources }
    expect(flags.map((bits: number) => bits | 3)).toEqual(sources.map((_, i) => requiredEdits(decoded, i) | 64))
    const terms = flags.map((flags: number) => ({ flags: flags | 3 }))
    const sizes = sources.map(s => s.frames)
    const names = sources.map(s => s.name)
    expect(editionBlockers(bytes, sizes, terms, names)).toEqual([])
    terms[1].flags &= ~64
    expect(editionBlockers(bytes, sizes, terms, names)).toEqual([names[1] + ' · Recut'])
    if (format === 'ending') {
      const rendered = renderArrangement(bytes, packed)
      const originalWav = renderArrangement(recipe, packed)
      const beforeEnding = 44 + 43 * 48000 * 4
      expect(Buffer.from(rendered.subarray(44, beforeEnding)).equals(originalWav.subarray(44, beforeEnding))).toBe(true)
      expect([...rendered.slice(-4)]).toEqual([0, 0, 0, 0])
    }
    const fingerprint = digest(bytes)
    expect(fingerprints.has(fingerprint), format).toBe(false)
    fingerprints.add(fingerprint)
  }
  expect(pack(session).recipe).toEqual(recipe)
  expect(() => arrangeEdition(mix, 'bumper', [], 40, 0)).toThrow(/inside/)
  expect(() => arrangeEdition(mix, 'clean', [], 1, 3)).toThrow(/Select/)
  expect(() => arrangeEdition(mix, 'instrumental', sources.map((_, i) => i), 0, 0)).toThrow(/silence/)
})
