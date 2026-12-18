export const db = (peak: number) => 20 * Math.log10(peak / 32768)
export const formatDb = (value: number) =>
  Number.isFinite(value) ? (Math.abs(value) < 0.05 ? 0 : value).toFixed(1).replace('-', '−') : '−∞'

export function peakOf(samples: Int16Array) {
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  return db(peak)
}

// ITU-R BS.1770 K-weighting stages at the canonical 48 kHz rate.
function filter(b0: number, b1: number, b2: number, a1: number, a2: number) {
  let z1 = 0, z2 = 0
  return (x: number) => {
    const y = b0 * x + z1
    z1 = b1 * x - a1 * y + z2
    z2 = b2 * x - a2 * y
    return y
  }
}

export function levels(samples: Int16Array) {
  const shelf = filter(1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585)
  const highPass = filter(1, -2, 1, -1.99004745483398, 0.99007225036621)
  let sum = 0, energy = 0, peak = 0
  const blocks: number[] = []
  const hop = 4800
  const ring = new Float64Array(4)
  let window = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!
    peak = Math.max(peak, Math.abs(sample))
    sum += sample * sample
    const weighted = highPass(shelf(sample / 32768))
    energy += weighted * weighted
    if ((i + 1) % hop === 0) {
      const slot = Math.floor(i / hop) % 4
      window += energy - ring[slot]!
      ring[slot] = energy
      energy = 0
      if (i + 1 >= hop * 4) blocks.push(window / (hop * 4))
    }
  }
  // Short clips use all available samples in a single partial window.
  if (!blocks.length) blocks.push((window + energy) / samples.length)
  const loudness = (e: number) => -0.691 + 10 * Math.log10(e)
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / (values.length || 1)
  const audible = blocks.filter(e => loudness(e) >= -70)
  const gate = mean(audible) / 10
  const peakDb = db(peak)
  return {
    peakDb, rmsDb: db(Math.sqrt(sum / samples.length)),
    lufs: loudness(mean(audible.filter(e => e >= gate))), clipping: peakDb >= -0.3,
  }
}
