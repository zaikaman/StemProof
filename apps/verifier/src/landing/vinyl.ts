// A pressed face is shared by all three discs. Draw the fine radial variations once,
// then let the browser project the faces and the independent moving reflections in 3D.
export function pressRecord() {
  const surface = document.createElement('canvas')
  const size = (surface.width = surface.height = 1536)
  const ctx = surface.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const radius = size / 2
  let seed = 101
  const grain = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296 - 0.5
  const rough = Float32Array.from({ length: size + 1 }, grain)
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x - radius,
        v = y - radius
      const r = Math.sqrt(u * u + v * v)
      const d = r / radius
      let l = 9
      if (d > 0.375 && d < 0.967) {
        const track = (d - 0.375) * 8.5
        const cuts = track % 1 < 0.038
        const groove = Math.cos(r * 2.25)
        l = cuts ? 4 : 20 + groove * 10 + 15 * rough[Math.floor(r * 2)]! + 3 * Math.sin(r * 0.16)
        if (track % 1 < 0.006) l = 66
      } else if (d > 0.967) {
        l = 9 + 28 * Math.pow(Math.sin((d - 0.967) * 95), 8)
      } else if (d > 0.32) {
        l = 10 + 4 * Math.sin(r * 0.6)
      }
      const value = l + grain() * 8
      pixels.data[i++] = value
      pixels.data[i++] = value
      pixels.data[i++] = value + 1
      pixels.data[i++] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  ctx.translate(radius, radius)
  for (const d of [0.32, 0.332, 0.374, 0.38, 0.965, 0.982, 0.995]) {
    ctx.strokeStyle = d > 0.97 ? '#878787' : '#3a3a3a'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(0, 0, d * radius, 0, Math.PI * 2)
    ctx.stroke()
  }
  return surface
}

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
    ctx.strokeStyle =
      'rgba(242,242,236,' + (0.42 + 0.32 * Math.cos(angle + phase) + 0.16 * Math.cos(angle * 3) ** 4) + ')'
    ctx.stroke()
  }
}
