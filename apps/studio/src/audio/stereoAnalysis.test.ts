import { describe, expect, test } from 'vitest'
import { channelsToAnalysisPcm, interleavedToAnalysisPcm } from './stereoAnalysis'

function interleave(left: Int16Array, right: Int16Array): Int16Array {
  const pcm = new Int16Array(left.length * 2)
  for (let i = 0; i < left.length; i++) {
    pcm[i * 2] = left[i]!
    pcm[i * 2 + 1] = right[i]!
  }
  return pcm
}

function analyze(left: Int16Array, right: Int16Array): { interleaved: number[]; channels: number[] } {
  const source = interleave(left, right)
  const original = source.slice()
  const fromInterleaved = interleavedToAnalysisPcm(source, 2)
  expect(source).toEqual(original)
  const fromChannels = channelsToAnalysisPcm([
    Float32Array.from(left, (value) => value / 32768),
    Float32Array.from(right, (value) => value / 32768),
  ])
  return { interleaved: Array.from(fromInterleaved), channels: Array.from(fromChannels) }
}

describe('stereo analysis PCM', () => {
  test('keeps left-only audio at full scale', () => {
    const left = Int16Array.from([12000, -6000, 9000, -9000])
    const right = new Int16Array(left.length)
    const result = analyze(left, right)
    expect(result.interleaved).toEqual(Array.from(left))
    expect(result.channels).toEqual(Array.from(left))
  })

  test('keeps right-only audio instead of discarding it', () => {
    const left = new Int16Array(4)
    const right = Int16Array.from([-8000, 4000, 16000, -16000])
    const result = analyze(left, right)
    expect(result.interleaved).toEqual(Array.from(right))
    expect(result.channels).toEqual(Array.from(right))
  })

  test('preserves identical channels without doubling or clipping', () => {
    const left = Int16Array.from([10922, -16384, 5000, -5000])
    const result = analyze(left, left.slice())
    expect(result.interleaved).toEqual(Array.from(left))
    expect(result.channels).toEqual(Array.from(left))
  })

  test('does not cancel opposite-phase channels', () => {
    const left = Int16Array.from([12000, -8000, 4000, -4000])
    const right = Int16Array.from(left, (value) => -value)
    const result = analyze(left, right)
    expect(result.interleaved).toEqual(Array.from(left))
    expect(result.channels).toEqual(Array.from(left))
  })

  test('keeps silence silent', () => {
    const silence = new Int16Array(8)
    const result = analyze(new Int16Array(4), new Int16Array(4))
    expect(result.interleaved).toEqual(Array.from(silence.subarray(0, 4)))
    expect(result.channels).toEqual(Array.from(silence.subarray(0, 4)))
  })

  test('clamps maximum PCM amplitudes without wraparound', () => {
    const max = Int16Array.from([32767, -32768, 32767, -32768])
    const identical = analyze(max, max.slice())
    expect(identical.interleaved).toEqual(Array.from(max))
    expect(identical.channels).toEqual(Array.from(max))

    const opposite = analyze(max, Int16Array.from(max, (value) => Math.max(-32768, Math.min(32767, -value))))
    for (const value of [...opposite.interleaved, ...opposite.channels]) {
      expect(value).toBeGreaterThanOrEqual(-32768)
      expect(value).toBeLessThanOrEqual(32767)
    }
    expect(opposite.interleaved).not.toEqual([0, 0, 0, 0])
    expect(opposite.channels).not.toEqual([0, 0, 0, 0])
  })
})
