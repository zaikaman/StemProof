import { test, expect } from 'vitest'
import { trimIn } from './commands'
import { createTimeline } from './store'
import { frameAt, duration, percent, gain } from './units'
import { originalMix } from '../orders/project'

const sources = [100, 80, 60].map((frames, i) => ({ frames, digest: String(i).repeat(64) }))
test('integer frames, bounds and coalesced gestures leave paid inputs unchanged', () => {
  const paid = { flags: [127, 127, 127], fixed: null }
  const recipe = originalMix(sources)
  const store = createTimeline(sources, recipe, paid)
  const state = store.getState
  state().begin()
  state().edit(1, { startFrame: 5 })
  state().edit(1, { startFrame: 30 })
  state().end()
  expect(state().recipe.tracks[1]?.startFrame).toBe(20)
  expect(state().dirty).toBe(true)
  state().undo()
  expect(state().recipe).toEqual(recipe)
  expect(state().dirty).toBe(false)
  state().redo()
  expect(state().recipe.tracks[1]?.startFrame).toBe(20)
  state().edit(1, { inFrame: 4 })
  state().edit(1, { outFrame: 0 })
  expect(state().recipe.tracks[1]?.outFrame).toBe(5)
  state().edit(1, { gainQ16: 999999 })
  expect(state().recipe.tracks[1]?.gainQ16).toBe(131072)
  expect(state().recipe.tracks[0]).toEqual(recipe.tracks[0])
  state().savePoint(state().recipe)
  const revision = state().revision
  state().edit(1, { mute: true })
  expect(state().revision).toBeGreaterThan(revision)
  expect(state().render).toBeUndefined()
  expect(state().accept({ revision, pcm: new Uint8Array(4), hash: '', signals: [], clipped: 0, peakDb: -Infinity })).toBe(false)
  state().restore()
  expect(state().dirty).toBe(false)
  expect(paid).toEqual({ flags: [127, 127, 127], fixed: null })
  expect(recipe).toEqual(originalMix(sources))
})
test('fixed arrangement and mute-equivalent zero gain', () => {
  const recipe = originalMix(sources)
  const state = createTimeline(sources, recipe, { flags: [95, 127, 127], fixed: null }).getState
  state().edit(0, { gainQ16: 0 })
  expect(state().error).toMatch(/mute/i)
  expect(state().recipe).toEqual(recipe)
  const fixed = createTimeline(sources, recipe, { flags: [63, 127, 127], fixed: recipe }).getState
  fixed().edit(0, { mute: true })
  expect(fixed().recipe).toEqual(recipe)
  expect(fixed().error).toMatch(/locked/i)
})
test('display conversions preserve the frame and Q16 units', () => {
  expect(duration(720000)).toBe('0:15.000')
  expect(frameAt(150, 300, 720000)).toBe(360000)
  for (const n of [0, 1, 32767, 65536, 131072]) expect(gain(percent(n))).toBe(n)
})

test('left edge can restore a trim without offset permission, within the master end', () => {
  const state = createTimeline(sources, originalMix(sources), {
    flags: [119, 127, 127],
    fixed: null,
  }).getState
  const drag = (delta: number) => state().edit(0, trimIn(state().recipe.tracks[0]!, delta, 119))
  drag(30)
  drag(-20)
  expect(state().recipe.tracks[0]).toMatchObject({ inFrame: 10, startFrame: 0 })
  state().edit(0, 95)
  drag(-100)
  expect(state().recipe.tracks[0]).toMatchObject({ inFrame: 5, startFrame: 0 })
})
