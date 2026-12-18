export const RATE = 48000
export const MAX_FRAMES = RATE * 120
export const UNITY = 65536
export const clamp = (value: number, min: number, max: number) => {
  if (!Number.isFinite(value) || max < min) throw Error('Check the frame range.')
  return Math.min(max, Math.max(min, Math.round(value)))
}
export const frameAt = (x: number, width: number, frames: number) => clamp((x / width) * frames, 0, frames)
export const percent = (q16: number) => (100 * q16) / UNITY
export const gain = (value: number) => clamp((value * UNITY) / 100, 0, UNITY * 2)
export function duration(frame: number) {
  const ms = Math.round((frame * 1000) / RATE)
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
