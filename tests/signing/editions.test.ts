import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { arrangementInputs, importRecording as inspect, initSync, renderArrangement } from '@stemproof/generated/stemproof.js'
import { encodeRecipe, importRecording, pack } from '../../apps/studio/src/audio/arrange'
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
  const digest = (wav: Uint8Array) => JSON.parse(inspect(wav)).digest
  const originalWav = renderArrangement(recipe, packed)
  const fingerprints = new Set([digest(originalWav)])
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
    const rendered = renderArrangement(bytes, packed)
    if (format === 'ending') {
      const beforeEnding = 44 + 43 * 48000 * 4
      expect(Buffer.from(rendered.subarray(44, beforeEnding)).equals(originalWav.subarray(44, beforeEnding))).toBe(true)
      expect([...rendered.slice(-4)]).toEqual([0, 0, 0, 0])
    }
    const fingerprint = digest(rendered)
    expect(fingerprints.has(fingerprint), format).toBe(false)
    fingerprints.add(fingerprint)
  }
  expect(pack(session).recipe).toEqual(recipe)
  expect(() => arrangeEdition(mix, 'bumper', [], 40, 0)).toThrow(/inside/)
  expect(() => arrangeEdition(mix, 'clean', [], 1, 3)).toThrow(/Select/)
  expect(() => arrangeEdition(mix, 'instrumental', sources.map((_, i) => i), 0, 0)).toThrow(/silence/)
}, 30000)

const RATE = 48_000

test('publishes the exact edition names', () => {
  expect(formats).toEqual({
    commercial: '30-second commercial',
    social: '15-second social edit',
    bumper: 'Six-second bumper',
    instrumental: 'Instrumental',
    voiceover: 'Voiceover bed',
    ending: 'Alternate ending',
    clean: 'Clean version',
  })
  expect(lengths).toEqual({ commercial: 30, social: 15, bumper: 6 })
})

test('arrangeEdition validates ranges with exact errors and writes the frame count', () => {
  const make = (frames = 40 * RATE, clipEnd = frames) => ({
    tracks: [{ gain: 65_536, pan: 0, mute: false }],
    clips: [{ source: 0, track: 0, from: 0, to: clipEnd, start: 0 }],
    frames,
    sources: ['a'],
  })
  const message = 'Choose a range inside the master. For longer cuts, extend the mix before licensing.'
  expect(() => arrangeEdition(make(), 'bumper', [], 40, 0)).toThrow(message)
  expect(() => arrangeEdition(make(), 'commercial', [], 35, 0)).toThrow(message)
  expect(() => arrangeEdition(make(), 'commercial', [], -1, 0)).toThrow(message)
  expect(() => arrangeEdition(make(), 'commercial', [], Infinity, 0)).toThrow(message)
  expect(() => arrangeEdition(make(), 'clean', [0], 0, NaN)).toThrow(message)
  expect(() => arrangeEdition(make(), 'clean', [0], 5, 5)).toThrow(message)
  expect(() => arrangeEdition(make(), 'clean', [0], 5, 4)).toThrow(message)
  expect(() => arrangeEdition(make(), 'clean', [0], 0, 41)).toThrow(message)
  expect(() => arrangeEdition(make(), 'clean', [], 0, 10)).toThrow('Select the recordings to silence.')
  expect(() => arrangeEdition(make(), 'instrumental', [], 0, 0)).toThrow('Select the recordings to silence.')
  expect(() => arrangeEdition(make(), 'voiceover', [], 0, 0)).not.toThrow()

  const frames = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(2)
  expect(frames(arrangeEdition(make(40 * RATE, 10 * RATE), 'commercial', [], 0, 0))).toBe(30 * RATE)
  expect(frames(arrangeEdition(make(), 'commercial', [], 0, 0))).toBe(30 * RATE)
  expect(frames(arrangeEdition(make(), 'commercial', [], 10, 0))).toBe(30 * RATE)
  expect(frames(arrangeEdition(make(), 'commercial', [], 10, 0))).toBe(30 * RATE)
  expect(frames(arrangeEdition(make(), 'ending', [], 0, 0))).toBe(40 * RATE)
  expect(frames(arrangeEdition(make(), 'ending', [], 0, 0))).toBe(40 * RATE)
  expect(frames(arrangeEdition(make(), 'clean', [0], 2, 8))).toBe(40 * RATE)
  const shifted = decodeMix(arrangeEdition(make(), 'commercial', [], 5, 0))
  expect(shifted.clips).toEqual([{ source: 0, track: 0, from: 5 * RATE, to: 35 * RATE, start: 0 }])
  expect(shifted.clips[0]!.from).toBe(5 * RATE)
  expect(shifted.clips[0]!.to).toBe(35 * RATE)
})

test('halves voiceover gain and keeps other format gains unchanged', () => {
  const mix = {
    tracks: [{ gain: 100_001, pan: 0, mute: false }],
    clips: [{ source: 0, track: 0, from: 0, to: 10 * RATE, start: 0 }],
    frames: 10 * RATE,
    sources: ['a'],
  }
  expect(decodeMix(arrangeEdition(mix, 'voiceover', [], 0, 0)).tracks[0]!.gain).toBe(50_001)
  expect(decodeMix(arrangeEdition(mix, 'ending', [], 0, 0)).tracks[0]!.gain).toBe(100_001)
})

test('clean splits selected recordings around the kept range and keeps other recordings whole', () => {
  const mix = {
    tracks: [
      { gain: 65_536, pan: 0, mute: false },
      { gain: 65_536, pan: 0, mute: false },
    ],
    clips: [
      { source: 0, track: 0, from: 0, to: 40 * RATE, start: 0 },
      { source: 1, track: 1, from: 0, to: 40 * RATE, start: 0 },
    ],
    frames: 40 * RATE,
    sources: ['a', 'b'],
  }
  const decoded = decodeMix(arrangeEdition(mix, 'clean', [0], 2, 8))
  expect(decoded.clips).toEqual([
    { source: 0, track: 0, from: 0, to: 2 * RATE, start: 0 },
    { source: 0, track: 0, from: 8 * RATE, to: 40 * RATE, start: 8 * RATE },
    { source: 1, track: 1, from: 0, to: 40 * RATE, start: 0 },
  ])
  expect(decoded.clips).toHaveLength(3)
})

test('muted placeholders keep every licensed source when its clip falls outside the range', () => {
  const mix = {
    tracks: [
      { gain: 65_536, pan: 0, mute: false },
      { gain: 65_536, pan: 0, mute: false },
    ],
    clips: [
      { source: 0, track: 0, from: 0, to: 40 * RATE, start: 0 },
      { source: 1, track: 1, from: 0, to: 2 * RATE, start: 35 * RATE },
    ],
    frames: 40 * RATE,
    sources: ['a', 'b'],
  }
  const decoded = decodeMix(arrangeEdition(mix, 'commercial', [], 0, 0))
  expect(decoded.tracks.map((t) => t.mute)).toEqual([false, true])
  expect(decoded.clips).toEqual([
    { source: 0, track: 0, from: 0, to: 30 * RATE, start: 0 },
    { source: 1, track: 1, from: 0, to: 2 * RATE, start: 0 },
  ])
  expect(decoded.clips).toHaveLength(2)
})

test('computes fades for full, trimmed, ending and ungated clips', () => {
  const one = (patch: {
    from?: number
    to?: number
    start?: number
    fadeIn?: number | undefined
    fadeOut?: number | undefined
    frames?: number
  }) => ({
    tracks: [{ gain: 65_536, pan: 0, mute: false }],
    clips: [{
      source: 0,
      track: 0,
      from: patch.from ?? 0,
      to: patch.to ?? 400,
      start: patch.start ?? 0,
      ...(patch.fadeIn === undefined ? {} : { fadeIn: patch.fadeIn }),
      ...(patch.fadeOut === undefined ? {} : { fadeOut: patch.fadeOut }),
    }],
    frames: patch.frames ?? 50 * RATE,
    sources: ['a'],
  })
  const full = decodeMix(arrangeEdition(one({ fadeIn: 100, fadeOut: 1000 }), 'voiceover', [], 0, 0))
  expect(full.clips).toEqual([{ source: 0, track: 0, from: 0, to: 400, start: 0, fadeIn: 100, fadeOut: 299 }])
  const cappedIn = decodeMix(arrangeEdition(one({ fadeIn: 500 }), 'voiceover', [], 0, 0))
  expect(cappedIn.clips).toEqual([{ source: 0, track: 0, from: 0, to: 400, start: 0, fadeIn: 399, fadeOut: 0 }])
  const shiftedIn = decodeMix(arrangeEdition(one({ from: 100, to: 400, fadeIn: 500 }), 'voiceover', [], 0, 0))
  expect(shiftedIn.clips).toEqual([{ source: 0, track: 0, from: 100, to: 400, start: 0, fadeIn: 299, fadeOut: 0 }])
  const shiftedOut = decodeMix(
    arrangeEdition(one({ from: 100, to: 400, fadeIn: 100, fadeOut: 1000 }), 'voiceover', [], 0, 0),
  )
  expect(shiftedOut.clips).toEqual([
    { source: 0, track: 0, from: 100, to: 400, start: 0, fadeIn: 100, fadeOut: 199 },
  ])

  const trimmedStart = decodeMix(
    arrangeEdition(one({ from: 100, to: 500, fadeIn: 50 }), 'commercial', [], 100 / RATE, 0),
  )
  expect(trimmedStart.clips).toEqual([{ source: 0, track: 0, from: 200, to: 500, start: 0 }])

  const trimmedEnd = decodeMix(arrangeEdition(one({ to: 40 * RATE, fadeOut: 50 }), 'commercial', [], 0, 0))
  expect(trimmedEnd.clips).toEqual([{ source: 0, track: 0, from: 0, to: 30 * RATE, start: 0 }])

  const ending = decodeMix(arrangeEdition(one({ to: 10 * RATE, fadeOut: 10, frames: 10 * RATE }), 'ending', [], 0, 0))
  expect(ending.clips).toEqual([{ source: 0, track: 0, from: 0, to: 10 * RATE, start: 0, fadeIn: 0, fadeOut: 2 * RATE }])
  const nearEnd = decodeMix(
    arrangeEdition(one({ to: 10 * RATE, fadeOut: undefined, frames: 10 * RATE }), 'voiceover', [], 0, 0),
  )
  expect(nearEnd.clips).toEqual([{ source: 0, track: 0, from: 0, to: 10 * RATE, start: 0 }])
})

test('excludes a clip that only touches the range boundary', () => {
  const mix = {
    tracks: [
      { gain: 65_536, pan: 0, mute: false },
      { gain: 65_536, pan: 0, mute: false },
    ],
    clips: [
      { source: 0, track: 0, from: 0, to: RATE, start: 10 * RATE },
      { source: 1, track: 1, from: 0, to: 50 * RATE, start: 0 },
    ],
    frames: 50 * RATE,
    sources: ['a', 'b'],
  }
  const decoded = decodeMix(arrangeEdition(mix, 'commercial', [], 11, 0))
  expect(decoded.clips).toEqual([
    { source: 1, track: 1, from: 11 * RATE, to: 41 * RATE, start: 0 },
    { source: 0, track: 0, from: 0, to: RATE, start: 0 },
  ])
  expect(decoded.tracks[0]!.mute).toBe(true)
  expect(decoded.clips).toHaveLength(2)
})

test('decodeMix round-trips track fields and both recipe versions', () => {
  const v3 = encodeRecipe({
    sources: ['a'],
    tracks: [
      { gain: 65_536, pan: 0, mute: false },
      { gain: 40_000, pan: -100, mute: true },
      { gain: 0, pan: 200, mute: false },
    ],
    clips: [{ source: 0, track: 0, from: 10, to: 200, start: 5, fadeIn: 7, fadeOut: 9 }],
  })
  expect(v3[0]).toBe(3)
  expect(decodeMix(v3)).toEqual({
    tracks: [
      { gain: 65_536, pan: 0, mute: false },
      { gain: 40_000, pan: -100, mute: true },
      { gain: 0, pan: 200, mute: false },
    ],
    clips: [{ source: 0, track: 0, from: 10, to: 200, start: 5, fadeIn: 7, fadeOut: 9 }],
  })
  const v2 = encodeRecipe({
    sources: ['a'],
    tracks: [{ gain: 65_536, pan: 0, mute: false }],
    clips: [{ source: 0, track: 0, from: 10, to: 200, start: 5 }],
  })
  expect(v2[0]).toBe(2)
  expect(decodeMix(v2).clips).toEqual([{ source: 0, track: 0, from: 10, to: 200, start: 5 }])
})

test('requiredEdits sets each edit bit and the multi-clip repeat bit', () => {
  type Session = Parameters<typeof requiredEdits>[0]
  const flagsFor = (
    clip: { from?: number; to?: number; start?: number; fadeIn?: number; fadeOut?: number } = {},
    track: { gain?: number; pan?: number; mute?: boolean } = {},
    clips = 1,
  ) => {
    const frames = 100
    const baseClip = {
      source: 0,
      track: 0,
      from: clip.from ?? 0,
      to: clip.to ?? frames,
      start: clip.start ?? 0,
      ...(clip.fadeIn === undefined ? {} : { fadeIn: clip.fadeIn }),
      ...(clip.fadeOut === undefined ? {} : { fadeOut: clip.fadeOut }),
    }
    const session = {
      sources: [{ frames }],
      tracks: [{ gain: track.gain ?? 65_536, pan: track.pan ?? 0, mute: track.mute ?? false }],
      clips: Array.from({ length: clips }, () => ({ ...baseClip })),
    } as unknown as Session
    return requiredEdits(session, 0, frames)
  }
  expect(flagsFor()).toBe(3)
  expect(flagsFor({ from: 1 })).toBe(7)
  expect(flagsFor({ to: 99 })).toBe(7)
  expect(flagsFor({ start: 1 })).toBe(11)
  expect(flagsFor({ fadeIn: 1 })).toBe(19)
  expect(flagsFor({ fadeOut: 1 })).toBe(19)
  expect(flagsFor({}, { gain: 65_535 })).toBe(19)
  expect(flagsFor({}, { mute: true })).toBe(35)
  expect(flagsFor({}, { gain: 0 })).toBe(51)
  expect(flagsFor({}, { pan: 1 })).toBe(515)
  expect(flagsFor({}, {}, 2)).toBe(259)
  expect(flagsFor({ from: 1, start: 1, fadeIn: 1 }, { pan: 1 }, 2)).toBe(259 | 4 | 8 | 16 | 512)
})

test('editionBlockers names anonymous recordings and lists edits in bit order', () => {
  const bytes = encodeRecipe({
    sources: ['a'],
    tracks: [{ gain: 40_000, pan: 0, mute: false }],
    clips: [{ source: 0, track: 0, from: 1, to: 99, start: 1 }],
  })
  expect(editionBlockers(bytes, [100], [{ flags: 3 }], [''])).toEqual([
    'Recording 1 · Trim, Offset, Gain and fades, Recut',
  ])
  expect(editionBlockers(bytes, [100], [{ flags: 3 }], ['My Track'])).toEqual([
    'My Track · Trim, Offset, Gain and fades, Recut',
  ])
  expect(editionBlockers(bytes, [100], [{ flags: 127 }], [''])).toEqual([])
})

