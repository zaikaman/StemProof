import type { Arrangement } from '../orders/project'

export function decodeArrangement(bytes: Uint8Array): Arrangement {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    masterFrames: view.getUint32(2),
    tracks: Array.from({ length: 3 }, (_, i) => {
      const pos = 6 + 17 * i
      return {
        inFrame: view.getUint32(pos), outFrame: view.getUint32(pos + 4),
        startFrame: view.getUint32(pos + 8), gainQ16: view.getUint32(pos + 12),
        mute: view.getUint8(pos + 16) === 1,
      }
    }),
  }
}

export function encodeArrangement({ masterFrames, tracks }: Arrangement, kind: 0 | 1) {
  if (tracks.length !== 3) throw Error('Select all three tracks.')
  const bytes = new Uint8Array(57)
  const view = new DataView(bytes.buffer)
  const field = (offset: number, n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error('Use whole, nonnegative frame and gain values.')
    view.setUint32(offset, n, false)
  }
  bytes[0] = 1
  bytes[1] = kind
  field(2, masterFrames)
  tracks.forEach((track, i) => {
    const pos = 6 + 17 * i
    field(pos, track.inFrame)
    field(pos + 4, track.outFrame)
    field(pos + 8, track.startFrame)
    field(pos + 12, track.gainQ16)
    if (typeof track.mute !== 'boolean') throw new Error('Invalid mute setting.')
    bytes[pos + 16] = Number(track.mute)
  })
  return bytes
}
