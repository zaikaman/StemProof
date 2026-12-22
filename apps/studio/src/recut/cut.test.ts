import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { initSync, renderMix } from '@stemproof/generated/stemproof.js'
import { cut, SIX_SECONDS } from './cut'
import { encodeArrangement } from '../timeline/recipe'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const sources = ['drums', 'bass', 'keys'].map(name => readFileSync('fixtures/audio/' + name + '.wav').subarray(44))
const recipe = {
  masterFrames: 720000,
  tracks: [
    { inFrame: 20, outFrame: 390000, startFrame: 0, gainQ16: 80003, mute: false },
    { inFrame: 2400, outFrame: 400000, startFrame: 320000, gainQ16: 43000, mute: false },
    { inFrame: 1, outFrame: 14000, startFrame: 2, gainQ16: 65536, mute: true },
  ],
}
function render(arrangement: typeof recipe, kind: 0 | 1) {
  const bytes = encodeArrangement(arrangement, kind)
  return Buffer.from(renderMix(bytes, sources[0]!, sources[1]!, sources[2]!).takePcm())
}
test.each([0, 216000, 432000])('every sample matches the original from frame %i', start => {
  const end = start + SIX_SECONDS
  const selected = cut(recipe, start, end)
  expect(selected.masterFrames).toBe(288000)
  expect(render(selected, 1).equals(render(recipe, 0).subarray(start * 4, end * 4))).toBe(true)
  expect(selected.tracks[2]!.mute).toBe(true)
  if (start === 216000) {
    expect(selected.tracks[0]).toMatchObject({ inFrame: 216020, outFrame: 390000, startFrame: 0 })
    expect(selected.tracks[1]).toMatchObject({ inFrame: 2400, outFrame: 186400, startFrame: 104000 })
  } else expect(selected.tracks[start ? 0 : 1]!.mute).toBe(true)
})
test('a track touching the boundary is excluded and cannot be silently dropped', () => {
  const selected = cut(recipe, 32000, 320000)
  expect(selected.tracks[1]).toMatchObject({ startFrame: 0, mute: true })
  expect(selected.tracks[2]).toEqual({ ...recipe.tracks[2], startFrame: 0 })
})
test.each([[-1, 1], [NaN, 1], [1, 1], [1, 0], [0.5, 4], [1, 2.4], [0, 720001]])(
  'reject invalid interval [%i, %i)', (start, end) =>
    expect(() => cut(recipe, start, end)).toThrow(
      'Choose a nonempty range of whole frames inside the original master.',
    ),
)
