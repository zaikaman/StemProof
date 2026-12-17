export const CANONICAL_SAMPLE_RATE = 48_000
export const MAX_CANONICAL_SECONDS = 120
export const MAX_CANONICAL_FRAMES = CANONICAL_SAMPLE_RATE * MAX_CANONICAL_SECONDS

export function encodePcmWav(samples: Int16Array, sampleRate: number, channels: number): Uint8Array {
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error('Invalid sample rate')
  if (!Number.isInteger(channels) || channels < 1 || channels > 2) throw new Error('Invalid channels')
  if (samples.length % channels !== 0) throw new Error('Sample count must align with channels')

  const dataBytes = samples.byteLength
  const headerBytes = 44
  const out = new Uint8Array(headerBytes + dataBytes)
  const view = new DataView(out.buffer)

  // RIFF header
  out.set([0x52, 0x49, 0x46, 0x46], 0) // "RIFF"
  view.setUint32(4, 36 + dataBytes, true)
  out.set([0x57, 0x41, 0x56, 0x45], 8) // "WAVE"

  // fmt chunk (PCM16)
  out.set([0x66, 0x6d, 0x74, 0x20], 12) // "fmt "
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)

  // data chunk
  out.set([0x64, 0x61, 0x74, 0x61], 36) // "data"
  view.setUint32(40, dataBytes, true)

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(headerBytes + i * 2, samples[i]!, true)
  }
  return out
}

export function generateCanonicalMonoWav(
  durationSeconds: number,
  freqHz = 220,
  amplitude = 0.5,
): Uint8Array {
  const frames = Math.round(durationSeconds * CANONICAL_SAMPLE_RATE)
  if (frames <= 0) throw new Error('Duration must be positive')
  const samples = new Int16Array(frames)
  const scale = Math.max(0, Math.min(1, amplitude)) * 32767
  const step = (2 * Math.PI * freqHz) / CANONICAL_SAMPLE_RATE
  for (let i = 0; i < frames; i++) {
    samples[i] = Math.round(Math.sin(i * step) * scale)
  }
  return encodePcmWav(samples, CANONICAL_SAMPLE_RATE, 1)
}

export function generateStereoWav(
  durationSeconds: number,
  sampleRate = 44_100,
  leftHz = 220,
  rightHz = 330,
  amplitude = 0.45,
): Uint8Array {
  const frames = Math.round(durationSeconds * sampleRate)
  if (frames <= 0) throw new Error('Duration must be positive')
  const samples = new Int16Array(frames * 2)
  const scale = Math.max(0, Math.min(1, amplitude)) * 32767
  const stepL = (2 * Math.PI * leftHz) / sampleRate
  const stepR = (2 * Math.PI * rightHz) / sampleRate
  for (let i = 0; i < frames; i++) {
    samples[i * 2] = Math.round(Math.sin(i * stepL) * scale)
    samples[i * 2 + 1] = Math.round(Math.sin(i * stepR) * scale)
  }
  return encodePcmWav(samples, sampleRate, 2)
}

export function generateClippingWav(durationSeconds = 1): Uint8Array {
  const frames = Math.round(durationSeconds * CANONICAL_SAMPLE_RATE)
  if (frames <= 0) throw new Error('Duration must be positive')
  const samples = new Int16Array(frames)
  const step = (2 * Math.PI * 440) / CANONICAL_SAMPLE_RATE
  for (let i = 0; i < frames; i++) {
    const raw = Math.sin(i * step) * 1.25
    const clamped = Math.max(-1, Math.min(1, raw))
    samples[i] = clamped >= 0 ? Math.round(clamped * 32767) : Math.round(clamped * 32768)
  }
  return encodePcmWav(samples, CANONICAL_SAMPLE_RATE, 1)
}

export function generateRhythmicMonoWav(
  durationSeconds: number,
  bpm: number,
  rootFreqHz = 220,
): Uint8Array {
  const frames = Math.round(durationSeconds * CANONICAL_SAMPLE_RATE)
  if (frames <= 0 || bpm <= 0) throw new Error('Invalid duration or BPM')
  const samples = new Int16Array(frames)
  const beatSamples = Math.round((60 / bpm) * CANONICAL_SAMPLE_RATE)
  const decayFrames = Math.round(CANONICAL_SAMPLE_RATE * 0.14)
  const step1 = (2 * Math.PI * rootFreqHz) / CANONICAL_SAMPLE_RATE
  const step2 = (2 * Math.PI * rootFreqHz * 1.5) / CANONICAL_SAMPLE_RATE

  for (let i = 0; i < frames; i++) {
    const posInBeat = i % beatSamples
    const transient = posInBeat < decayFrames ? Math.exp((-6 * posInBeat) / decayFrames) : 0.08
    const tone = 0.65 * Math.sin(i * step1) + 0.35 * Math.sin(i * step2)
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(tone * transient * 26_000)))
  }
  return encodePcmWav(samples, CANONICAL_SAMPLE_RATE, 1)
}
