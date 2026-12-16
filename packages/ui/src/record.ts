// A pressed face is shared by all three discs. Draw the fine radial variations once,
// then let the browser project the faces and the independent moving reflections in 3D.
const faceUrls = new Map<string, string>()

export function pressRecord(size = 768, withShine = false) {
  const surface = document.createElement('canvas')
  surface.width = surface.height = size
  const ctx = surface.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const radius = size / 2
  const scale = 1536 / size
  let seed = 101
  const grain = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296 - 0.5
  const rough = Float32Array.from({ length: 1537 }, grain)
  for (let y = 0, i = 0; y < size; y++) {
    const v = y - radius
    const vv = v * v
    for (let x = 0; x < size; x++) {
      const u = x - radius
      const r = Math.sqrt(u * u + vv)
      const d = r / radius
      const nr = r * scale
      let l = 9
      if (d > 0.375 && d < 0.967) {
        const track = (d - 0.375) * 8.5
        const frac = track - Math.floor(track)
        const cuts = frac < 0.038
        const groove = Math.cos(r * 2.15)
        l = cuts ? 4 : 20 + groove * 10 + 15 * rough[Math.floor(nr * 2)]! + 3 * Math.sin(nr * 0.16)
        if (frac < 0.006) l = 66
      } else if (d > 0.967) {
        const s = Math.sin((d - 0.967) * 95)
        const s2 = s * s
        const s4 = s2 * s2
        l = 9 + 28 * s4 * s4
      } else if (d > 0.32) {
        l = 10 + 4 * Math.sin(nr * 0.6)
      }
      if (withShine && d > 0.33 && d < 0.985) {
        const theta = Math.atan2(v, u)
        const glare = Math.max(0, Math.cos(2 * (theta - 0.52))) ** 4
        l += glare * 32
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
  ctx.lineWidth = Math.max(1, size / 1024)
  for (const d of [0.32, 0.332, 0.374, 0.38, 0.965, 0.982, 0.995]) {
    ctx.strokeStyle = d > 0.97 ? '#878787' : '#3a3a3a'
    ctx.beginPath()
    ctx.arc(0, 0, d * radius, 0, Math.PI * 2)
    ctx.stroke()
  }
  return surface
}

export function pressRecordUrl(size = 768, withShine = false) {
  const key = `${size}:${withShine ? 1 : 0}`
  let url = faceUrls.get(key)
  if (!url) {
    url = pressRecord(size, withShine).toDataURL('image/png')
    faceUrls.set(key, url)
  }
  return url
}
