import { expect, test } from 'vitest'
import { formatDb, levels } from './levels'

test('mono loudness and RMS use the entire recording, including late peaks', () => {
  const samples = Int16Array.from({ length: 48000 }, (_, i) => Math.round(16384 * Math.sin(i * Math.PI / 24)))
  const tone = levels(samples)
  expect(tone.peakDb).toBeCloseTo(-6.02, 2)
  expect(tone.rmsDb).toBeCloseTo(-9.03, 2)
  expect(tone.lufs).toBeCloseTo(-9, 1)
  expect(tone.clipping).toBe(false)
  const threshold = 32768 * 10 ** (-0.3 / 20)
  samples[samples.length - 1] = -Math.floor(threshold)
  expect(levels(samples).clipping).toBe(false)
  samples[samples.length - 1] = -Math.ceil(threshold)
  expect(levels(samples).clipping).toBe(true)
})

test('digital silence has no finite level or clipping warning', () => {
  const silent = levels(new Int16Array(1))
  expect(silent).toEqual({ peakDb: -Infinity, rmsDb: -Infinity, lufs: -Infinity, clipping: false })
  expect(formatDb(silent.lufs)).toBe('−∞')
})
