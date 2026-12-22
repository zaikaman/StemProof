import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { originalMix, replaceTrack, encodeRecipe, randomId, type Track } from './project'

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

const track = (frames: number): Track => ({ inFrame: 0, outFrame: frames, startFrame: 0, gainQ16: 65536, mute: false })

describe('order projects', () => {
  it('creates unique 64-character hex identifiers', () => {
    const a = randomId()
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(randomId()).not.toBe(a)
  })

  it('creates an original mix from sources', () => {
    const mix = originalMix([{ digest: 'a', frames: 100 }, { digest: 'b', frames: 200 }])
    expect(mix.masterFrames).toBe(200)
    expect(mix.tracks).toHaveLength(2)
    expect(mix.tracks[1]).toMatchObject({ outFrame: 200, gainQ16: 65536, mute: false })
  })

  it('replaces one slot and expands the master when needed', () => {
    const mix = originalMix([{ digest: 'a', frames: 100 }, { digest: 'b', frames: 100 }])
    const next = replaceTrack(mix, 1, 300)
    expect(next.masterFrames).toBe(300)
    expect(next.tracks[1]!.outFrame).toBe(300)
    expect(next.tracks[0]).toEqual(mix.tracks[0])
    expect(() => replaceTrack(mix, -1, 10)).toThrow(/Invalid track slot/)
    expect(() => replaceTrack(mix, 2, 10)).toThrow(/Invalid track slot/)
    expect(() => replaceTrack(mix, 0, 0)).toThrow(/Invalid track frame count/)
    expect(() => replaceTrack(mix, 0, 1.5)).toThrow(/Invalid track frame count/)
  })

  it('encodes a valid three-track recipe and rejects invalid ones', () => {
    const sources = [
      { digest: 'a', frames: 100 },
      { digest: 'b', frames: 100 },
      { digest: 'c', frames: 100 },
    ]
    const tracks = [track(100), track(100), track(100)]
    expect(encodeRecipe(100, tracks, sources)).toMatch(/^[0-9a-f]+$/)
    expect(() => encodeRecipe(100, tracks.slice(0, 2), sources)).toThrow(/Select all three tracks/)
    expect(() => encodeRecipe(100, tracks, sources.slice(0, 2))).toThrow(/Select all three tracks/)
    const tooLong = [track(100), track(100), track(200)]
    expect(() => encodeRecipe(100, tooLong, sources)).toThrow(/Each track must fit/)
  })
})
