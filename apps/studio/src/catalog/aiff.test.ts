import { expect, test } from 'vitest'
import { decodeAiff } from './aiff'

class AiffBuilder {
  private chunks: Uint8Array[] = []

  chunk(tag: string, data: Uint8Array) {
    const out = new Uint8Array(8 + data.length + (data.length & 1))
    out.set(new TextEncoder().encode(tag), 0)
    new DataView(out.buffer).setUint32(4, data.length)
    out.set(data, 8)
    this.chunks.push(out)
  }

  comm(channels: number, frames: number, bits: number, rate = 48000) {
    const data = new Uint8Array(18)
    const view = new DataView(data.buffer)
    view.setUint16(0, channels)
    view.setUint32(2, frames)
    view.setUint16(6, bits)
    view.setUint16(8, 16383 + 15)
    view.setBigUint64(10, BigInt(rate) << 48n)
    this.chunk('COMM', data)
  }

  ssnd(samples: number[], offset = 0) {
    const data = new Uint8Array(8 + offset + samples.length)
    new DataView(data.buffer).setUint32(0, offset)
    samples.forEach((sample, i) => {
      data[8 + offset + i] = sample & 0xff
    })
    this.chunk('SSND', data)
  }

  bytes() {
    const body = new Uint8Array(4 + this.chunks.reduce((sum, c) => sum + c.length, 0))
    body.set(new TextEncoder().encode('AIFF'), 0)
    let at = 4
    for (const chunk of this.chunks) {
      body.set(chunk, at)
      at += chunk.length
    }
    const out = new Uint8Array(8 + body.length)
    out.set(new TextEncoder().encode('FORM'), 0)
    new DataView(out.buffer).setUint32(4, body.length)
    out.set(body, 8)
    return out
  }
}

function context() {
  return {
    createBuffer(channels: number, frames: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(frames))
      return {
        numberOfChannels: channels,
        length: frames,
        sampleRate: rate,
        getChannelData: (ch: number) => data[ch]!,
      }
    },
  } as unknown as OfflineAudioContext
}

test('decodes 8, 16, 24 and 32-bit PCM AIFF with offsets and padding', () => {
  const eight = new AiffBuilder()
  eight.comm(1, 2, 8)
  eight.ssnd([0x80, 0x7f])
  expect(decodeAiff(eight.bytes(), context()).getChannelData(0)).toEqual(new Float32Array([-1, 127 / 128]))

  const sixteen = new AiffBuilder()
  sixteen.chunk('NAME', new Uint8Array([1]))
  sixteen.comm(2, 2, 16)
  const ssnd = new Uint8Array(8 + 2 + 8)
  new DataView(ssnd.buffer).setUint32(0, 2)
  new DataView(ssnd.buffer).setInt16(10, 16384)
  new DataView(ssnd.buffer).setInt16(12, -16384)
  new DataView(ssnd.buffer).setInt16(14, 32767)
  new DataView(ssnd.buffer).setInt16(16, -32768)
  sixteen.chunk('SSND', ssnd)
  const stereo = decodeAiff(sixteen.bytes(), context())
  expect(stereo.getChannelData(0)[0]).toBeCloseTo(16384 / 32768)
  expect(stereo.getChannelData(1)[0]).toBeCloseTo(-16384 / 32768)
  expect(stereo.getChannelData(0)[1]).toBeCloseTo(32767 / 32768)
  expect(stereo.getChannelData(1)[1]).toBe(-1)

  for (const width of [3, 4]) {
    const builder = new AiffBuilder()
    builder.comm(1, 1, width * 8)
    const data = new Uint8Array(width)
    data[0] = 0x80
    builder.ssnd(Array.from(data))
    expect(decodeAiff(builder.bytes(), context()).getChannelData(0)[0]).toBeCloseTo(-1)
  }
})

test('rejects malformed containers and unsupported formats', () => {
  const good = () => {
    const builder = new AiffBuilder()
    builder.comm(1, 2, 8)
    builder.ssnd([0, 1])
    return builder.bytes()
  }

  const badTag = good()
  badTag.set(new TextEncoder().encode('NOPE'), 0)
  expect(() => decodeAiff(badTag, context())).toThrow(/uncompressed PCM AIFF/)

  const badForm = good()
  badForm.set(new TextEncoder().encode('NOPE'), 8)
  expect(() => decodeAiff(badForm, context())).toThrow(/uncompressed PCM AIFF/)

  const badLength = good()
  new DataView(badLength.buffer).setUint32(4, 99)
  expect(() => decodeAiff(badLength, context())).toThrow(/uncompressed PCM AIFF/)

  const overrun = good()
  new DataView(overrun.buffer).setUint32(16, 0xffff)
  expect(() => decodeAiff(overrun, context())).toThrow(/uncompressed PCM AIFF/)

  const shortComm = new AiffBuilder()
  shortComm.chunk('COMM', new Uint8Array(17))
  shortComm.ssnd([0, 1])
  expect(() => decodeAiff(shortComm.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const dup = new AiffBuilder()
  dup.comm(1, 2, 8)
  dup.comm(1, 2, 8)
  dup.ssnd([0, 1])
  expect(() => decodeAiff(dup.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const duplicateSsnd = new AiffBuilder()
  duplicateSsnd.comm(1, 2, 8)
  duplicateSsnd.ssnd([0, 1])
  duplicateSsnd.ssnd([0, 1])
  expect(() => decodeAiff(duplicateSsnd.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const shortSsnd = new AiffBuilder()
  shortSsnd.comm(1, 2, 8)
  shortSsnd.chunk('SSND', new Uint8Array(7))
  expect(() => decodeAiff(shortSsnd.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const missingComm = new AiffBuilder()
  missingComm.ssnd([0, 1])
  expect(() => decodeAiff(missingComm.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const missingSsnd = new AiffBuilder()
  missingSsnd.comm(1, 2, 8)
  expect(() => decodeAiff(missingSsnd.bytes(), context())).toThrow(/uncompressed PCM AIFF/)
})

test('rejects invalid sample layouts and long recordings', () => {
  const withParams = (channels: number, frames: number, bits: number, rate = 48000, dataBytes?: number) => {
    const builder = new AiffBuilder()
    builder.comm(channels, frames, bits, rate)
    const total = dataBytes ?? frames * channels * (bits / 8)
    builder.ssnd(Array.from({ length: total }, () => 0))
    return builder
  }
  expect(() => decodeAiff(withParams(1, 1, 12, 48000, 2).bytes(), context())).toThrow(/uncompressed PCM AIFF/)
  expect(() => decodeAiff(withParams(0, 1, 8, 48000, 0).bytes(), context())).toThrow(/uncompressed PCM AIFF/)
  expect(() => decodeAiff(withParams(9, 1, 8).bytes(), context())).toThrow(/uncompressed PCM AIFF/)
  expect(() => decodeAiff(withParams(1, 0, 8, 48000, 0).bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const nonIntegerRate = new AiffBuilder()
  const comm = new Uint8Array(18)
  const view = new DataView(comm.buffer)
  view.setUint16(0, 1)
  view.setUint32(2, 1)
  view.setUint16(6, 8)
  view.setUint16(8, 16383 + 62)
  view.setBigUint64(10, 88201n)
  nonIntegerRate.chunk('COMM', comm)
  nonIntegerRate.ssnd([0])
  expect(() => decodeAiff(nonIntegerRate.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  expect(() => decodeAiff(withParams(1, 1, 8, 4000, 1).bytes(), context())).toThrow(/uncompressed PCM AIFF/)
  expect(() => decodeAiff(withParams(1, 1, 8, 200000, 1).bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const tooSmall = new AiffBuilder()
  tooSmall.comm(1, 4, 8)
  tooSmall.ssnd([0])
  expect(() => decodeAiff(tooSmall.bytes(), context())).toThrow(/uncompressed PCM AIFF/)

  const tooLong = withParams(1, 8000 * 121, 8, 8000)
  expect(() => decodeAiff(tooLong.bytes(), context())).toThrow(/120 seconds/)
})
