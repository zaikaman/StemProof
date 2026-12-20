import { importRecording } from '../../../generated/stemproof.js'

const rate = 48_000
const markerPeriod = rate * 5
const markerLength = rate / 5

// Fourth-order Butterworth low-pass at 8 kHz, split into two stable biquads.
function lowPass(q: number) {
  const w = 2 * Math.PI * 8000 / rate
  const alpha = Math.sin(w) / (2 * q)
  const b = (1 - Math.cos(w)) / (2 * (1 + alpha))
  const a1 = -2 * Math.cos(w) / (1 + alpha)
  const a2 = (1 - alpha) / (1 + alpha)
  let z1 = 0, z2 = 0
  return (x: number) => {
    const y = b * x + z1
    z1 = 2 * b * x - a1 * y + z2
    z2 = b * x - a2 * y
    return y
  }
}

export function synthesizePreviewWav(original: Uint8Array): Uint8Array<ArrayBuffer> {
  const { frames, offset, channels } = JSON.parse(importRecording(original))
  const input = new DataView(original.buffer, original.byteOffset + offset, frames * 2 * channels)
  // Strip ancillary chunks, including any embedded source or delivery metadata.
  const out = new Uint8Array(44 + frames * 2 * channels)
  const view = new DataView(out.buffer)
  out.set(new TextEncoder().encode('RIFF    WAVEfmt '))
  view.setUint32(4, out.length - 8, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2 * channels, true)
  view.setUint16(32, 2 * channels, true)
  view.setUint16(34, 16, true)
  out.set(new TextEncoder().encode('data'), 36)
  view.setUint32(40, frames * 2 * channels, true)
  let changed = false
  for (let ch = 0; ch < channels; ch++) {
    const first = lowPass(1 / (2 * Math.cos(Math.PI / 8)))
    const second = lowPass(1 / (2 * Math.cos(3 * Math.PI / 8)))
    for (let i = 0; i < frames; i++) {
      const pos = (i * channels + ch) * 2
      const sample = input.getInt16(pos, true)
      const t = i % markerPeriod
      // A raised-cosine envelope keeps the 880 Hz audition marker click-free.
      const marker = t < markerLength
        ? 512 * Math.sin(Math.PI * t / markerLength) ** 2 * Math.sin(2 * Math.PI * 880 * t / rate)
        : 0
      const value = Math.max(-32768, Math.min(32767, Math.round(second(first(sample)) + marker)))
      view.setInt16(44 + pos, value, true)
      changed ||= sample !== value
    }
  }
  if (!changed) out[44] = out[44]! ^ 1
  return out
}
