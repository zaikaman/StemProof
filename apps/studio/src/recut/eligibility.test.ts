import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import type { Arrangement } from '../orders/project'
import { recutEligibility } from './eligibility'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const frames = 480000
const mix: Arrangement = {
  masterFrames: frames,
  tracks: [0, 1, 2].map(() => ({
    inFrame: 0, outFrame: frames, startFrame: 0, gainQ16: 65536, mute: false,
  })),
}
const slots = [0, 1, 2].map((slot) => ({
  flags: 127, frames, label: ['Maya', 'James', 'Sofia'][slot]!,
}))

test('accepts a six-second cut only when every required operation is allowed', () => {
  expect(recutEligibility(mix, slots)).toEqual({ allowed: true, blockers: [] })
  const lockedTrim = slots.map((slot, index) => index === 1 ? { ...slot, flags: 123 } : slot)
  const denied = recutEligibility(mix, lockedTrim)
  expect(denied.allowed).toBe(false)
  expect(denied.blockers).toContain('James: trim is locked for a 6s recut.')
  const review = slots.map((slot, index) => index === 2 ? { ...slot, flags: 255 } : slot)
  const manual = recutEligibility(mix, review)
  expect(manual.allowed).toBe(false)
  expect(manual.blockers).toContain('Sofia: manual review is required.')
})

test('requires six seconds of audio and all three loaded tracks', () => {
  const short = { ...mix, masterFrames: 1000 }
  expect(recutEligibility(short, slots).blockers[0]).toContain('at least six seconds')
  expect(recutEligibility(mix, slots.slice(0, 2)).blockers[0]).toContain('all three')
})
