import { expect, test } from 'vitest'
import { MAX_FRAMES, RATE } from '../timeline/units'
import { previewBuffer } from './preview'

function context() {
  const channels: Float32Array[][] = []
  const fake = {
    createBuffer(count: number, frames: number, rate: number) {
      expect(count).toBe(2)
      expect(rate).toBe(RATE)
      const data = [new Float32Array(frames), new Float32Array(frames)]
      channels.push(data)
      return {
        numberOfChannels: count,
        length: frames,
        sampleRate: rate,
        getChannelData: (channel: number) => data[channel]!,
      }
    },
  }
  return { fake: fake as unknown as AudioContext, channels }
}

test('decodes aligned little-endian stereo PCM', () => {
  const pcm = new Uint8Array(8)
  const view = new DataView(pcm.buffer)
  view.setInt16(0, 16384, true)
  view.setInt16(2, -16384, true)
  view.setInt16(4, 32767, true)
  view.setInt16(6, -32768, true)
  const { fake, channels } = context()
  previewBuffer(fake, pcm)
  expect(channels[0]![0]![0]).toBeCloseTo(0.5)
  expect(channels[0]![0]![1]).toBeCloseTo(32767 / 32768)
  expect(channels[0]![1]![0]).toBeCloseTo(-0.5)
  expect(channels[0]![1]![1]).toBe(-1)
})

test('decodes unaligned PCM through a DataView', () => {
  const backing = new Uint8Array(9)
  const view = new DataView(backing.buffer)
  view.setInt16(1, 8192, true)
  view.setInt16(3, -8192, true)
  const pcm = backing.subarray(1)
  const { fake, channels } = context()
  previewBuffer(fake, pcm)
  expect(channels[0]![0]![0]).toBeCloseTo(0.25)
  expect(channels[0]![1]![0]).toBeCloseTo(-0.25)
})

test('rejects empty, partial and oversized stereo previews', () => {
  const { fake } = context()
  expect(() => previewBuffer(fake, new Uint8Array())).toThrow('Invalid stereo preview.')
  expect(() => previewBuffer(fake, new Uint8Array(3))).toThrow('Invalid stereo preview.')
  expect(() => previewBuffer(fake, new Uint8Array(MAX_FRAMES * 4 + 4))).toThrow('Invalid stereo preview.')
})
