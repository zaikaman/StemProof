import { RATE, MAX_FRAMES } from '../timeline/units'

const isLittleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
const SAMPLE_SCALE = 1 / 32768

export function previewBuffer(context: AudioContext, pcm: Uint8Array) {
  if (!pcm.length || pcm.length % 4 || pcm.length > MAX_FRAMES * 4) throw Error('Invalid stereo preview.')
  const frameCount = pcm.length / 4
  const buffer = context.createBuffer(2, frameCount, RATE)
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  if (isLittleEndian && pcm.byteOffset % 2 === 0) {
    const view16 = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)
    for (let i = 0, j = 0; i < frameCount; i++, j += 2) {
      left[i] = view16[j]! * SAMPLE_SCALE
      right[i] = view16[j + 1]! * SAMPLE_SCALE
    }
  } else {
    const bytes = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    for (let i = 0; i < frameCount; i++) {
      left[i] = bytes.getInt16(4 * i, true) * SAMPLE_SCALE
      right[i] = bytes.getInt16(4 * i + 2, true) * SAMPLE_SCALE
    }
  }
  return buffer
}
