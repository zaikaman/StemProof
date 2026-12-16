// A bundle of projected circular grooves opens into oscillating traces.
// Depth changes the light and spacing, and the playback spectrum drives displacement.
const TEAL_BUCKETS = [
  'rgba(45,212,191,0.22)',
  'rgba(45,212,191,0.36)',
  'rgba(45,212,191,0.50)',
  'rgba(45,212,191,0.66)',
  'rgba(45,212,191,0.82)',
  'rgba(204,251,241,0.72)',
] as const

export function traceSound(
  canvas: HTMLCanvasElement,
  phase: number,
  spread: number,
  frequency: Uint8Array,
  compact = false,
) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width,
    h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.lineWidth = Math.max(0.8, w / 1600)
  const aspect = Math.min(w * 0.45, h)
  const curves = compact ? 40 : 68
  const steps = compact ? 92 : 150
  const paths = TEAL_BUCKETS.map(() => new Path2D())

  for (let j = 0; j < curves; j++) {
    const t = j / curves,
      angle = t * Math.PI * 2
    const alpha = 0.42 + 0.32 * Math.cos(angle + phase) + 0.16 * Math.cos(angle * 3) ** 4
    const bucket = j % 6 === 0 ? 5 : Math.min(4, Math.max(0, Math.floor(((alpha - 0.1) / 0.8) * 5)))
    const path = paths[bucket]!
    for (let i = 0; i <= steps; i++) {
      const u = i / steps,
        x = (u - 0.5) * 2
      const a = angle + 7 * x + phase
      const amp = (frequency[Math.floor(Math.abs(x) * 60)] ?? 0) / 255
      const twist = x * 5 + phase * 0.63
      const z = Math.cos(a) * (0.45 + 0.25 * Math.sin(twist))
      const k = 1 / (1 - z * 0.29)
      const y =
        0.095 * Math.sin(twist) +
        (0.19 + 0.08 * Math.cos(5 * x + phase) + 0.06 * amp) * Math.sin(a) +
        0.065 * Math.cos(angle * 3 + twist * 2)
      const px = w * (0.5 + x * 0.68 * k)
      const py = h * 0.5 + (y * spread + 0.03 * Math.sin(a)) * aspect * k
      if (i === 0) path.moveTo(px, py)
      else path.lineTo(px, py)
    }
  }

  for (let b = 0; b < paths.length; b++) {
    ctx.strokeStyle = TEAL_BUCKETS[b]!
    ctx.stroke(paths[b]!)
  }
}
