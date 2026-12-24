const SILENCE_RATIO = 1e-12
const CANCELLATION_RATIO = 0.25
const FULL_SCALE = 32768

type SampleReader = (channel: number, frame: number) => number

function toPcm16(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value))
  return Math.max(-32768, Math.min(32767, Math.round(clamped * FULL_SCALE)))
}

function mixForAnalysis(channelCount: number, frames: number, read: SampleReader): Int16Array {
  const mono = new Int16Array(Math.max(0, frames))
  if (channelCount <= 0 || frames <= 0) return mono

  const energies = new Float64Array(channelCount)
  for (let channel = 0; channel < channelCount; channel++) {
    for (let frame = 0; frame < frames; frame++) {
      const sample = read(channel, frame)
      energies[channel]! += sample * sample
    }
  }

  let dominant = 0
  for (let channel = 1; channel < channelCount; channel++) {
    if (energies[channel]! > energies[dominant]!) dominant = channel
  }
  const maxEnergy = energies[dominant]!
  if (maxEnergy === 0) return mono

  const active: number[] = []
  for (let channel = 0; channel < channelCount; channel++) {
    if (energies[channel]! > maxEnergy * SILENCE_RATIO) active.push(channel)
  }

  if (active.length === 1) {
    const channel = active[0]!
    for (let frame = 0; frame < frames; frame++) mono[frame] = toPcm16(read(channel, frame))
    return mono
  }

  let midEnergy = 0
  let activeEnergy = 0
  for (const channel of active) activeEnergy += energies[channel]!
  const meanEnergy = activeEnergy / active.length

  for (let frame = 0; frame < frames; frame++) {
    let sum = 0
    for (const channel of active) sum += read(channel, frame)
    const value = sum / active.length
    midEnergy += value * value
    mono[frame] = toPcm16(value)
  }

  // A phase-inverted stereo mix can cancel when averaged. Keep the stronger
  // channel at full scale instead of turning audible material into silence.
  if (midEnergy <= meanEnergy * CANCELLATION_RATIO) {
    for (let frame = 0; frame < frames; frame++) mono[frame] = toPcm16(read(dominant, frame))
  }
  return mono
}

export function interleavedToAnalysisPcm(samples: Int16Array, channels: number): Int16Array {
  const channelCount = Number.isFinite(channels) && channels >= 1 ? Math.floor(channels) : 1
  const frames = Math.floor(samples.length / channelCount)
  if (channelCount === 1) return samples.slice(0, frames)
  return mixForAnalysis(channelCount, frames, (channel, frame) => samples[frame * channelCount + channel]! / FULL_SCALE)
}

export function channelsToAnalysisPcm(channels: readonly Float32Array[]): Int16Array {
  const channelCount = channels.length
  if (!channelCount) return new Int16Array(0)
  let frames = channels[0]!.length
  for (let channel = 1; channel < channelCount; channel++) {
    frames = Math.min(frames, channels[channel]!.length)
  }
  return mixForAnalysis(channelCount, frames, (channel, frame) => channels[channel]![frame]!)
}
