import { readFileSync } from 'node:fs'
import { initSync, renderArrangement } from '@stemproof/generated/stemproof.js'
import { expect, test } from 'vitest'
import { duck, matchesScore, timecode } from './score'
import { encodeRecipe, pack, type Session } from '../audio/arrange'
import type { Listing } from '../catalog/arrangement'

const limits = { unity: 65536, pan: 32767, clips: 32, tracks: 16, frames: 5760000, sources: 16, bytes: 134217728 }
function session(allowedFlags = 1023): Session {
  const listing = { id: 'music', grant: { allowedFlags } } as Listing
  return {
    sources: [{ id: 'recording', name: 'Keys', channels: 1, pcm: new Uint8Array(96000), frames: 48000, listing }],
    tracks: [{ gain: limits.unity, pan: -1200, mute: false }],
    clips: [{ source: 0, track: 0, start: 0, from: 0, to: 48000, fadeIn: 500, fadeOut: 700 }],
  }
}

test('voiceover bed preserves edge fades, pan and original gain outside the ramps', () => {
  const original = session()
  const result = duck(original, 12000, 36000, 25, limits)
  expect(result.clips).toHaveLength(3)
  expect(result.clips[1]).toMatchObject({ from: 0, to: 12000, fadeIn: 500, fadeOut: 7200 })
  expect(result.clips[2]).toMatchObject({ from: 36000, start: 36000, fadeIn: 11299, fadeOut: 700 })
  expect(result.tracks.map(t => t.gain)).toEqual([16384, 49152])
  expect(result.tracks.every(t => t.pan === -1200)).toBe(true)
  expect(original).toEqual(session())
  expect(duck(session(16), 0, 48000, 50, limits).tracks[0]?.gain).toBe(32768)
  expect(timecode(48000 * 60 + 24000)).toBe('01:00.500')
})

test.each([4, 8, 16, 256])('denies the entire partial duck without flag %i', bit => {
  const original = session(1023 ^ bit)
  expect(() => duck(original, 12000, 36000, 25, limits)).toThrow(/Signed terms/)
  expect(original).toEqual(session(1023 ^ bit))
})

test('rejects a fade collision or insufficient space before applying any edits', () => {
  expect(() => duck(session(), 100, 36000, 25, limits)).toThrow(/fades/)
  expect(() => duck(session(), 12000, 36000, 25, { ...limits, tracks: 1 })).toThrow(/more tracks/)
})

test('the production renderer attenuates speech ranges and restores the surrounding music', () => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const mix = session()
  mix.tracks[0]!.pan = 0
  new Int16Array(mix.sources[0]!.pcm.buffer).fill(8000)
  const { recipe, packed } = pack(duck(mix, 12000, 28000, 25))
  const wav = Buffer.from(renderArrangement(recipe, packed))
  const sample = (frame: number) => wav.readInt16LE(wav.indexOf('data') + 8 + frame * 4)
  expect([3000, 13000, 27000, 42000].map(sample)).toEqual([8000, 2000, 2000, 8000])
})

test('reference delivery requires the same recordings and recipe', () => {
  const mix = session()
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const order = { ids: ['music'], recipe: encodeRecipe(mix) }
  expect(matchesScore(mix, order)).toBe(true)
  expect(matchesScore(mix, { ...order, ids: ['other'] })).toBe(false)
  mix.tracks[0]!.mute = true
  expect(matchesScore(mix, order)).toBe(false)
})

