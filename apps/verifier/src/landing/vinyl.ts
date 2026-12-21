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
  compact: boolean,
  progress: number,
  pointerX: number,
  pointerY: number,
) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width,
    h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.lineWidth = Math.max(0.8, w / 1600)
  const aspect = Math.min(w * 0.45, h)
  const curves = compact ? 32 : 54
  const steps = compact ? 92 : 150
  const sweep = Math.sin(progress * Math.PI) ** 2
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
      // One bundle of grooves crosses the valley, rises between scenes and
      // opens all the way across the screen when the edition is signed.
      const slide = x + pointerX * 0.12 - progress * 0.43
      const ribbon = 0.73 - 0.23 * sweep + 0.07 * Math.sin(slide * 3 + phase * 0.3)
        + (0.017 + 0.045 * sweep + amp * 0.03) * Math.sin(a)
        + 0.065 * Math.cos(slide * 5 + angle * 0.14) * Math.sin(progress * 3)
      const py = h * ((ribbon + pointerY * 0.05) * (1 - spread) + 0.5 * spread)
        + y * spread * aspect * k
      if (i === 0) path.moveTo(px, py)
      else path.lineTo(px, py)
    }
  }

  ctx.globalAlpha = 0.19 + 0.49 * sweep + 0.81 * spread
  for (let b = 0; b < paths.length; b++) {
    ctx.strokeStyle = TEAL_BUCKETS[b]!
    ctx.stroke(paths[b]!)
  }
  // Depth, rather than playback time, determines the path through the stars.
  ctx.fillStyle = '#b3ffe4'
  for (let i = 1; i <= 156; i++) {
    const depth = ((i * 0.371 + progress * 0.39) % 1)
    const x = (i * 0.618 % 1) - 0.5
    const y = (i * 0.723 % 1) - 0.5
    const scale = 1 / (1.35 - depth)
    const radius = (0.38 + depth ** 4 * 1.65) * w / 1300
    ctx.globalAlpha = Math.sin(depth * Math.PI) * (0.24 + 0.68 * sweep)
    ctx.beginPath()
    ctx.arc(w * (0.5 + (x - pointerX * 0.05) * scale), h * (0.5 + (y - pointerY * 0.05) * scale), radius, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}
