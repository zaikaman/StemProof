const rate = 48_000
const markerPeriod = rate * 5
const markerLength = rate / 5
const RIFF_WAVE_FMT = new TextEncoder().encode('RIFF    WAVEfmt ')
const DATA_TAG = new TextEncoder().encode('data')
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

// Precompute raised-cosine 880 Hz audition marker once at module load.
const MARKER_TABLE = new Float64Array(markerLength)
for (let t = 0; t < markerLength; t++) {
  MARKER_TABLE[t] = 512 * Math.sin(Math.PI * t / markerLength) ** 2 * Math.sin(2 * Math.PI * 880 * t / rate)
}

// Fourth-order Butterworth low-pass at 8 kHz, split into two stable biquads.
function biquadCoeffs(q: number) {
  const w = 2 * Math.PI * 8000 / rate
  const alpha = Math.sin(w) / (2 * q)
  const inv = 1 / (1 + alpha)
  return {
    b: (1 - Math.cos(w)) * 0.5 * inv,
    a1: -2 * Math.cos(w) * inv,
    a2: (1 - alpha) * inv,
  }
}

const C1 = biquadCoeffs(1 / (2 * Math.cos(Math.PI / 8)))
const C2 = biquadCoeffs(1 / (2 * Math.cos(3 * Math.PI / 8)))

export function renderPreview(
  original: Uint8Array,
  { frames, offset, channels }: { frames: number; offset: number; channels: number },
): Uint8Array<ArrayBuffer> {
  const byteLength = frames * 2 * channels
  // Strip ancillary chunks, including any embedded source or delivery metadata.
  const out = new Uint8Array(44 + byteLength)
  const view = new DataView(out.buffer)
  out.set(RIFF_WAVE_FMT)
  view.setUint32(4, out.length - 8, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2 * channels, true)
  view.setUint16(32, 2 * channels, true)
  view.setUint16(34, 16, true)
  out.set(DATA_TAG, 36)
  view.setUint32(40, byteLength, true)
  let changed = false
  const { b: b1, a1: a11, a2: a12 } = C1
  const { b: b2, a1: a21, a2: a22 } = C2
  const twoB1 = 2 * b1
  const twoB2 = 2 * b2
  const inByteOffset = original.byteOffset + offset

  if (IS_LITTLE_ENDIAN && (inByteOffset & 1) === 0) {
    const src = new Int16Array(original.buffer, inByteOffset, frames * channels)
    const dst = new Int16Array(out.buffer, 44, frames * channels)
    for (let ch = 0; ch < channels; ch++) {
      let z11 = 0, z12 = 0, z21 = 0, z22 = 0
      let t = 0
      for (let i = 0, idx = ch; i < frames; i++, idx += channels) {
        const sample = src[idx]!
        const y1 = b1 * sample + z11
        z11 = twoB1 * sample - a11 * y1 + z12
        z12 = b1 * sample - a12 * y1
        const y2 = b2 * y1 + z21
        z21 = twoB2 * y1 - a21 * y2 + z22
        z22 = b2 * y1 - a22 * y2
        const marker = t < markerLength ? MARKER_TABLE[t]! : 0
        if (++t === markerPeriod) t = 0
        const rounded = Math.round(y2 + marker)
        const value = rounded < -32768 ? -32768 : rounded > 32767 ? 32767 : rounded
        dst[idx] = value
        if (sample !== value) changed = true
      }
    }
  } else {
    const input = new DataView(original.buffer, inByteOffset, byteLength)
    for (let ch = 0; ch < channels; ch++) {
      let z11 = 0, z12 = 0, z21 = 0, z22 = 0
      let t = 0
      for (let i = 0; i < frames; i++) {
        const pos = (i * channels + ch) * 2
        const sample = input.getInt16(pos, true)
        const y1 = b1 * sample + z11
        z11 = twoB1 * sample - a11 * y1 + z12
        z12 = b1 * sample - a12 * y1
        const y2 = b2 * y1 + z21
        z21 = twoB2 * y1 - a21 * y2 + z22
        z22 = b2 * y1 - a22 * y2
        const marker = t < markerLength ? MARKER_TABLE[t]! : 0
        if (++t === markerPeriod) t = 0
        const rounded = Math.round(y2 + marker)
        const value = rounded < -32768 ? -32768 : rounded > 32767 ? 32767 : rounded
        view.setInt16(44 + pos, value, true)
        if (sample !== value) changed = true
      }
    }
  }
  if (!changed) out[44] = out[44]! ^ 1
  return out
}
