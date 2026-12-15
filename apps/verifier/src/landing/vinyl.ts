// A bundle of projected circular grooves opens into three oscillating traces.
// Depth changes the light and spacing, and the playback spectrum drives displacement.
export function traceSound(canvas: HTMLCanvasElement, phase: number, spread: number, frequency: Uint8Array) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width,
    h = canvas.height
  ctx.clearRect(0, 0, w, h)
  ctx.lineWidth = Math.max(0.8, w / 1750)
  const aspect = Math.min(w * 0.45, h)
  for (let j = 0; j < 84; j++) {
    const t = j / 84,
      angle = t * Math.PI * 2
    ctx.beginPath()
    for (let i = 0; i <= 220; i++) {
      const u = i / 220,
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
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    const alpha = 0.42 + 0.32 * Math.cos(angle + phase) + 0.16 * Math.cos(angle * 3) ** 4
    ctx.strokeStyle = j % 6 === 0 ? `rgba(204,251,241,${alpha})` : `rgba(45,212,191,${alpha})`
    ctx.stroke()
  }
}
