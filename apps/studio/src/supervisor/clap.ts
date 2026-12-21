import { fftInPlace } from '../catalog/fft.ts'
export const revision = '49bc4fb0d489530de1f4752b1ad0a875e280e876'
export const checksum = 'd70f3cd73c53e71885e168c396398a9eac29fd7d990ca807578de20752e3696f'
export const processing = 'laion-8fa0f1c6-slaney-center10-v1'
export const filename = 'audio_model_int8.onnx'
export const modelUrl =
  'https://huggingface.co/bdrgon/clap-htsat-unfused-audio-embedder-onnx/resolve/' + revision + '/' + filename

// LAION unfused processor. Use the same deterministic center crop on both sides.
const samples = 480000
const mel = (hz: number) => (hz < 1000 ? hz * 0.015 : 15 + (27 * Math.log(hz / 1000)) / Math.log(6.4))
const hz = (m: number) => (m < 15 ? m / 0.015 : 1000 * Math.pow(6.4, (m - 15) / 27))
const edges = Array.from({ length: 66 }, (_, i) => hz(mel(50) + ((mel(14000) - mel(50)) * i) / 65))
const filters = Array.from({ length: 64 }, (_, i) => {
  const left = edges[i]!,
    center = edges[i + 1]!,
    right = edges[i + 2]!
  const weights = []
  for (let bin = Math.ceil((left * 1024) / 48000); (bin * 48000) / 1024 < right; bin++) {
    const f = (bin * 48000) / 1024
    weights.push({
      bin,
      weight: (2 * Math.min((f - left) / (center - left), (right - f) / (right - center))) / (right - left),
    })
  }
  return weights
})
const hann = Float64Array.from({ length: 1024 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 1024))
export function features(input: Float32Array) {
  if (!input.length) throw Error('Choose nonempty audio.')
  const x = new Float32Array(samples)
  if (input.length >= samples) {
    const start = Math.floor((input.length - samples) / 2)
    x.set(input.subarray(start, start + samples))
  } else for (let offset = 0; offset + input.length <= samples; offset += input.length) x.set(input, offset)
  const out = new Float32Array(1001 * 64)
  const re = new Float64Array(1024),
    im = new Float64Array(1024)
  for (let frame = 0; frame <= 1000; frame++) {
    for (let i = 0; i < 1024; i++) {
      const j = Math.abs(frame * 480 + i - 512)
      re[i] = x[j >= samples ? 2 * samples - 2 - j : j]! * hann[i]!
    }
    im.fill(0)
    fftInPlace(re, im)
    for (let i = 0; i < 513; i++) re[i] = re[i]! ** 2 + im[i]! ** 2
    filters.forEach((weights, i) => {
      let power = 0
      for (const { bin, weight } of weights) power += re[bin]! * weight
      out[frame * 64 + i] = 10 * Math.log10(Math.max(1e-10, power))
    })
  }
  return out
}
export function valid(v: unknown): v is number[] {
  return Array.isArray(v) && v.length === 512 && v.every(Number.isFinite) && Math.abs(Math.hypot(...v) - 1) < 0.001
}
export function similarity(a: number[], b: number[]) {
  if (!valid(a) || !valid(b)) throw Error('Invalid reference vector.')
  return a.reduce((sum, x, i) => sum + x * b[i]!, 0)
}
