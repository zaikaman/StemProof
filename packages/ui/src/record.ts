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
