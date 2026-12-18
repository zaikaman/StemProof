import { camelotForKey } from './musicalKeys'

export interface AudioAnalysis {
  bpm: number | null
  bpmConfidence: number
  musicalKey: string | null
  camelot: string | null
  keyConfidence: number
  energy: number
  durationSeconds: number
}

const DEFAULT_SAMPLE_RATE = 48_000
const ANALYSIS_CAP_SECONDS = 30
const HOP_SIZE = 512
const WINDOW_SIZE = 1024
const FFT_SIZE = 4096

// Krumhansl-Schmuckler pitch-class profiles starting on tonic (index 0)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88] as const
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] as const

const MAJOR_NAMES = [
  'C major',
  'Db major',
  'D major',
  'Eb major',
  'E major',
  'F major',
  'F# major',
  'G major',
  'Ab major',
  'A major',
  'Bb major',
  'B major',
] as const

const MINOR_NAMES = [
  'C minor',
  'C# minor',
  'D minor',
  'Eb minor',
  'E minor',
  'F minor',
  'F# minor',
  'G minor',
  'Ab minor',
  'A minor',
  'Bb minor',
  'B minor',
] as const

function pearsonRotation(chroma: Float64Array, profile: readonly number[], tonic: number): number {
  let sumX = 0
  let sumY = 0
  for (let i = 0; i < 12; i++) {
    sumX += chroma[(tonic + i) % 12]!
    sumY += profile[i]!
  }
  const meanX = sumX / 12
  const meanY = sumY / 12
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < 12; i++) {
    const dx = chroma[(tonic + i) % 12]! - meanX
    const dy = profile[i]! - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const denom = Math.sqrt(denX * denY)
  return denom > 1e-12 ? num / denom : 0
}

/** Pure in-place radix-2 Cooley-Tukey FFT. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length
  let j = 0
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i]!
      const ti = im[i]!
      re[i] = re[j]!
      im[i] = im[j]!
      re[j] = tr
      im[j] = ti
    }
    let bit = n >> 1
    while (bit > 0 && (j & bit) !== 0) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (-2 * Math.PI) / len
    const wStepRe = Math.cos(angle)
    const wStepIm = Math.sin(angle)
    for (let start = 0; start < n; start += len) {
      let wRe = 1
      let wIm = 0
      for (let k = 0; k < half; k++) {
        const even = start + k
        const odd = even + half
        const oddRe = re[odd]! * wRe - im[odd]! * wIm
        const oddIm = re[odd]! * wIm + im[odd]! * wRe
        re[odd] = re[even]! - oddRe
        im[odd] = im[even]! - oddIm
        re[even] = re[even]! + oddRe
        im[even] = im[even]! + oddIm
        const nextWRe = wRe * wStepRe - wIm * wStepIm
        wIm = wRe * wStepIm + wIm * wStepRe
        wRe = nextWRe
      }
    }
  }
}

export function computeRmsEnergy(pcm: Int16Array): number {
  if (pcm.length === 0) return 0
  let sumSq = 0
  for (let i = 0; i < pcm.length; i++) {
    const s = pcm[i]! / 32768
    sumSq += s * s
  }
  const rms = Math.sqrt(sumSq / pcm.length)
  return Math.min(1, Math.round(Math.min(1, rms / 0.5) * 100) / 100)
}

export function estimateBpm(
  pcm: Int16Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
): { bpm: number | null; confidence: number } {
  if (pcm.length < WINDOW_SIZE || sampleRate <= 0) {
    return { bpm: null, confidence: 0 }
  }
  const limit = Math.min(pcm.length, sampleRate * ANALYSIS_CAP_SECONDS)
  const frameCount = Math.floor((limit - WINDOW_SIZE) / HOP_SIZE) + 1
  if (frameCount < 24) {
    return { bpm: null, confidence: 0 }
  }

  const onset = new Float64Array(frameCount)
  let prevLogEnergy = 0
  let maxOnset = 0
  for (let k = 0; k < frameCount; k++) {
    const offset = k * HOP_SIZE
    let sumSq = 0
    for (let i = 0; i < WINDOW_SIZE; i++) {
      const s = pcm[offset + i]! / 32768
      sumSq += s * s
    }
    const rms = Math.sqrt(sumSq / WINDOW_SIZE)
    const logEnergy = Math.log1p(100 * rms)
    if (k >= 2) {
      const diff = Math.max(0, logEnergy - prevLogEnergy)
      onset[k] = diff
      if (diff > maxOnset) maxOnset = diff
    }
    prevLogEnergy = logEnergy
  }

  if (maxOnset < 0.08) {
    return { bpm: null, confidence: 0 }
  }

  const envRate = sampleRate / HOP_SIZE
  const minLag = Math.max(1, Math.floor((envRate * 60) / 180))
  const maxLag = Math.min(frameCount - 4, Math.ceil((envRate * 60) / 60))
  if (maxLag <= minLag) {
    return { bpm: null, confidence: 0 }
  }

  const r = new Float64Array(maxLag + 2)
  const evalEnd = Math.min(frameCount - 2, maxLag + 1)
  for (let lag = Math.max(1, minLag - 1); lag <= evalEnd; lag++) {
    let dot = 0
    let normA = 0
    let normB = 0
    const end = frameCount - lag
    for (let t = 2; t < end; t++) {
      const a = onset[t]!
      const b = onset[t + lag]!
      dot += a * b
      normA += a * a
      normB += b * b
    }
    r[lag] = normA > 1e-12 && normB > 1e-12 ? dot / Math.sqrt(normA * normB) : 0
  }

  let bestLag = -1
  let bestScore = -1
  for (let lag = minLag; lag <= maxLag; lag++) {
    const corr = r[lag]!
    if (corr <= 0) continue
    const candBpm = (envRate * 60) / lag
    const prior = Math.exp(-0.5 * (Math.log2(candBpm / 118) / 0.65) ** 2)
    let score = corr * prior
    const halfLag = Math.round(lag / 2)
    if (halfLag >= minLag && halfLag <= maxLag && r[halfLag]! > 0.75 * corr) {
      score *= 0.55
    }
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }

  if (bestLag < 0 || r[bestLag]! < 0.15) {
    return { bpm: null, confidence: 0 }
  }

  let refinedLag = bestLag
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = r[bestLag - 1]!
    const y1 = r[bestLag]!
    const y2 = r[bestLag + 1]!
    const denom = y0 - 2 * y1 + y2
    if (denom < -1e-12) {
      const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom))
      refinedLag = bestLag + delta
    }
  }

  let rawBpm = (envRate * 60) / refinedLag
  while (rawBpm < 60) rawBpm *= 2
  while (rawBpm > 180) rawBpm /= 2

  return {
    bpm: Math.round(rawBpm),
    confidence: Number(Math.max(0, Math.min(1, r[bestLag]!)).toFixed(2)),
  }
}

export function estimateKey(
  pcm: Int16Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
): { musicalKey: string | null; camelot: string | null; confidence: number } {
  if (pcm.length < 1024 || sampleRate <= 0) {
    return { musicalKey: null, camelot: null, confidence: 0 }
  }

  const maxSamples = Math.min(pcm.length, sampleRate * ANALYSIS_CAP_SECONDS)
  const dsLen = Math.floor(maxSamples / 4)
  if (dsLen < 256) {
    return { musicalKey: null, camelot: null, confidence: 0 }
  }

  const downsampled = new Float64Array(dsLen)
  for (let i = 0; i < dsLen; i++) {
    const base = i * 4
    downsampled[i] = (pcm[base]! + pcm[base + 1]! + pcm[base + 2]! + pcm[base + 3]!) / (4 * 32768)
  }

  const effectiveRate = sampleRate / 4
  const maxFrames = 48
  const frameStarts: number[] = []
  if (dsLen <= FFT_SIZE) {
    frameStarts.push(0)
  } else {
    const span = dsLen - FFT_SIZE
    const count = Math.min(maxFrames, Math.max(1, Math.floor(dsLen / (FFT_SIZE / 2))))
    for (let f = 0; f < count; f++) {
      frameStarts.push(count === 1 ? 0 : Math.floor((f * span) / (count - 1)))
    }
  }

  const activeLen = Math.min(FFT_SIZE, dsLen)
  const hann = new Float64Array(activeLen)
  for (let i = 0; i < activeLen; i++) {
    hann[i] = activeLen > 1 ? 0.5 * (1 - Math.cos((2 * Math.PI * i) / (activeLen - 1))) : 1
  }

  const re = new Float64Array(FFT_SIZE)
  const im = new Float64Array(FFT_SIZE)
  const chroma = new Float64Array(12)

  const minBin = Math.max(1, Math.ceil((55 * FFT_SIZE) / effectiveRate))
  const maxBin = Math.min(FFT_SIZE / 2 - 1, Math.floor((2093 * FFT_SIZE) / effectiveRate))

  for (const start of frameStarts) {
    re.fill(0)
    im.fill(0)
    for (let i = 0; i < activeLen; i++) {
      re[i] = downsampled[start + i]! * hann[i]!
    }
    fftInPlace(re, im)

    for (let bin = minBin; bin <= maxBin; bin++) {
      const mag = Math.hypot(re[bin]!, im[bin]!)
      if (mag <= 1e-8) continue
      const freq = (bin * effectiveRate) / FFT_SIZE
      const midi = 69 + 12 * Math.log2(freq / 440)
      const nearest = Math.round(midi)
      const pc = ((nearest % 12) + 12) % 12
      const weight = Math.cos(Math.min(0.5, Math.abs(midi - nearest)) * Math.PI)
      chroma[pc]! += mag * weight
    }
  }

  let chromaSum = 0
  for (let i = 0; i < 12; i++) chromaSum += chroma[i]!
  if (chromaSum <= 1e-6) {
    return { musicalKey: null, camelot: null, confidence: 0 }
  }

  for (let i = 0; i < 12; i++) chroma[i]! /= chromaSum

  let bestCorr = -Infinity
  let bestKey: string | null = null
  for (let tonic = 0; tonic < 12; tonic++) {
    const maj = pearsonRotation(chroma, MAJOR_PROFILE, tonic)
    if (maj > bestCorr) {
      bestCorr = maj
      bestKey = MAJOR_NAMES[tonic]!
    }
    const min = pearsonRotation(chroma, MINOR_PROFILE, tonic)
    if (min > bestCorr) {
      bestCorr = min
      bestKey = MINOR_NAMES[tonic]!
    }
  }

  if (bestCorr <= 0.05 || !bestKey) {
    return { musicalKey: null, camelot: null, confidence: 0 }
  }

  return {
    musicalKey: bestKey,
    camelot: camelotForKey(bestKey),
    confidence: Number(Math.max(0, Math.min(1, bestCorr)).toFixed(2)),
  }
}

export function analyzeAudio(pcm: Int16Array, sampleRate = DEFAULT_SAMPLE_RATE): AudioAnalysis {
  const { bpm, confidence: bpmConfidence } = estimateBpm(pcm, sampleRate)
  const { musicalKey, camelot, confidence: keyConfidence } = estimateKey(pcm, sampleRate)
  const energy = computeRmsEnergy(pcm)
  const durationSeconds = sampleRate > 0 ? Number((pcm.length / sampleRate).toFixed(2)) : 0
  return {
    bpm,
    bpmConfidence,
    musicalKey,
    camelot,
    keyConfidence,
    energy,
    durationSeconds,
  }
}
