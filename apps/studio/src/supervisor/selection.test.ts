import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { initSync, importRecording } from '@stemproof/generated/stemproof.js'
import { validateListing, type Listing } from '../catalog/arrangement'
import { channel } from '../audio/arrange'
import { shortlist, available, cost, type Specs } from './selection'
import { compile } from './compile'
import { quoteMix } from './agentMix'
import { features, similarity, valid } from './clap'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const base = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))
const recordings = base
  .slice(0, 3)
  .map((row: Listing & { audio: string }) => {
    const wav = readFileSync('fixtures/' + row.audio)
    const { frames, channels, digest, offset } = JSON.parse(importRecording(wav))
    const id = [
      digest.slice(0, 8),
      digest.slice(8, 12),
      digest.slice(12, 16),
      digest.slice(16, 20),
      digest.slice(20, 32),
    ].join('-')
    const listing = { ...row, id, frames, channels, bpm: 120, musicalKey: 'D minor' }
    validateListing(listing)
    return { listing, frames, channels, id: digest, pcm: wav.slice(offset), name: row.title }
  }) as import('../audio/arrange').Recording[]
const rows = recordings.map((s) => s.listing!)
const request: Specs = {
  seconds: 30,
  reveal: 18,
  cueInstrument: 'drums',
  minBpm: 110,
  maxBpm: 130,
  key: null,
  maxXlm: '12',
  instruments: ['drums'],
  preferences: ['energetic'],
  edits: ['trim', 'gain', 'repeat', 'recut'],
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T00:00:00Z'))
})
afterEach(() => vi.useRealTimers())
test('only unpaid recordings are quoted and a single placement grant is respected', () => {
  const mix = shortlist(rows, { ...request, reveal: null, cueInstrument: null })[0]!
  const session = { sources: recordings, tracks: rows.map(channel), clips: mix.clips }
  const purchases = mix.rows.map(row => ({
    id: row.id, source: row.grant.source, title: row.title, smartAccount: 'budget',
    frames: row.frames, artist: row.artistName, price: row.grant.minPrice, state: 'approved',
    until: Date.now() / 1000 + 600, flags: 1023, txHash: '',
  }))
  const first = { ...purchases[0]!, flags: 127 }
  const quote = quoteMix(mix.rows, session, [first], 'budget')
  expect(quote.total).toBe(40000000n)
  expect(quote.blocked).toBe('')
  expect(quote.clips.filter(c => c.source === 0)).toHaveLength(1)
  expect(quoteMix(mix.rows, session, purchases, 'budget').total).toBe(0n)
  expect(quoteMix(mix.rows, session, purchases, 'other').total).toBe(60000000n)
  expect(quoteMix(mix.rows, session, [{ ...first, state: 'verifying' }], 'budget').blocked).toBeTruthy()
})
test('three signed recordings, one price per source and an exact reveal', () => {
  const mix = shortlist([...rows, ...rows], request)[0]!
  expect(mix.price).toBe(60000000n)
  expect(mix.clips.filter((c) => c.source === 0)[0]!.start).toBe(18 * 48000)
  expect(shortlist(rows.toReversed(), request)[0]).toEqual(mix)
  expect(cost(rows[0]!, rows[0]!.grant.payee)).toBe(0n)
  expect(shortlist(rows, request, rows[0]!.grant.payee)[0]?.price).toBe(40000000n)
})
test('a mood alone auditions a matching pair with an editable default length', () => {
  const catalog = rows.map((r, i) => ({ ...r, genre: i === 2 ? 'Funk' : 'Orchestral' }))
  const mood: Specs = {
    seconds: null, reveal: null, cueInstrument: null, preferences: ['epic', 'cinematic orchestral'],
    instruments: [], minBpm: null, maxBpm: null, key: null, edits: [], maxXlm: null,
  }
  const mix = shortlist(catalog, mood)[0]!
  expect(mix.rows.map((r) => r.genre)).toEqual(['Orchestral', 'Orchestral'])
  const end = (spec: Specs) => Math.max(...shortlist(catalog, spec)[0]!.clips.map(c => c.start + c.to - c.from))
  expect(end(mood)).toBe(30 * 48000)
  expect(end({ ...mood, seconds: 6 })).toBe(6 * 48000)
  expect(mood.seconds).toBeNull()
})
test('strict exclusions and exclusive end date', () => {
  const r = rows[0]!
  expect(available(r, r.grant.validUntil)).toBe(false)
  expect(available(r, String(+r.grant.validUntil - 1))).toBe(true)
  expect(available({ ...r, active: false })).toBe(false)
  expect(() => shortlist(rows, { ...request, reveal: 35 })).toThrow(/reveal/)
  expect(() => shortlist(rows, { ...request, maxXlm: '1' })).toThrow(/budget/)
  expect(() =>
    shortlist(
      rows.map((r) => ({ ...r, bpm: null })),
      request,
    ),
  ).toThrow(/tempo/)
  expect(() =>
    shortlist(
      rows.map((r) => ({ ...r, musicalKey: null })),
      { ...request, key: 'D minor' },
    ),
  ).toThrow(/key/)
  expect(() => shortlist([], request)).toThrow()
  expect(() => validateListing({ ...r, grant: { ...r.grant, minPrice: '1' } })).toThrow()
})
test('a bad final edit leaves the base and undo input unchanged', () => {
  const choice = shortlist(rows, request)[0]!
  const session = {
    sources: choice.rows.map((r) => recordings.find((s) => s.listing === r)!),
    tracks: rows.map(channel),
    clips: choice.clips,
  }
  const gain = { operation: 'trackPercent' as const, value: 55, clip: 1 }
  expect(() => compile(session, [gain, { operation: 'fadeOut', value: 90, clip: 1 }])).toThrow()
  expect(session.tracks[0]).toEqual(channel())
  const result = compile(session, [gain, { operation: 'fadeOut', value: 2, clip: 1 }])
  expect(result.clips[0]!.fadeOut).toEqual(96000)
  expect(session.clips[0]!.fadeOut).toBeUndefined()
})
test('centered CLAP features and normalized cosine inputs', () => {
  const silence = features(new Float32Array(480000))
  expect(silence.length).toBe(64064)
  expect(silence.every((value) => value === -100)).toBe(true)
  const a = Array(512).fill(0)
  a[0] = 1
  expect(valid(a)).toBe(true)
  expect(similarity(a, a)).toBe(1)
  expect(valid([...a, 0])).toBe(false)
  a[1] = NaN
  expect(valid(a)).toBe(false)
})

test('style requests find aligned, signed recordings in the complete Marketplace', () => {
  const additions = JSON.parse(readFileSync('fixtures/arrangement-catalog-additions.json', 'utf8'))
  const catalog = [...base.map((row: Listing) => ({ ...row, bpm: 120, musicalKey: 'D minor', tags: ['Pack: First Session', row.title] })), ...additions].map((row: Listing & { audio: string }) => {
    const { frames, channels, digest } = JSON.parse(importRecording(readFileSync('fixtures/' + row.audio)))
    return { ...row, frames, channels, id: digest }
  })
  expect(catalog).toHaveLength(72)
  const style: Specs = {
    seconds: null, reveal: null, cueInstrument: null, preferences: [],
    instruments: [], minBpm: null, maxBpm: null, key: null, edits: [], maxXlm: null,
  }
  const flute = shortlist(catalog, { ...style, preferences: ['Japanese'], instruments: ['flute'] })
  expect(flute[0]?.rows[0]?.title).toBe('Bamboo Mist')
  for (const [preference, packs] of [
    ['Japanese music', ['Moon Gate', 'Last Train']],
    ['Japanese traditional flute', ['Moon Gate']],
    ['Marvel music', ['Sky Guard']],
    ['heroic orchestral superhero brass', ['Sky Guard']],
    ['something soft', ['First Snow', 'After Rain', 'Clear Water']],
    ['soft gentle piano', ['First Snow']],
    ['scary suspense', ['Cold Corridor']],
    ['arcade game', ['Pixel Sprint']],
    ['afrobeats', ['Heat Index']],
    ['synthwave', ['Redline']],
    ['western', ['High Mesa']],
    ['trap', ['Sub Level']],
  ] as const) {
    const mix = shortlist(catalog, { ...style, preferences: [preference] })[0]!
    const selected = new Set(mix.rows.map(row => row.tags?.[0]))
    expect(selected.size, preference).toBe(1)
    expect(packs.map(name => 'Pack: ' + name), preference).toContain([...selected][0])
    expect(mix.rows.length).toBeGreaterThanOrEqual(2)
  }
})
