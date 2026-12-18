import { originalMix, type Arrangement, type Track, type Source } from '../orders/project'
import { unhex } from '../keys/keyfile'
import { clamp, UNITY, MAX_FRAMES } from './units'

export type License = { flags: number[]; fixed: Arrangement | null }

export function decodeOriginal(hex: string): Arrangement {
  const raw = unhex(hex)
  if (raw.length !== 57 || raw[0] !== 1 || raw[1] !== 0) throw Error('Expected an original v1 arrangement.')
  const view = new DataView(raw.buffer)
  const tracks = [6, 23, 40].map((pos) => {
    if (view.getUint8(pos + 16) > 1) throw Error('Invalid mute flag.')
    return {
      inFrame: view.getUint32(pos),
      outFrame: view.getUint32(pos + 4),
      startFrame: view.getUint32(pos + 8),
      gainQ16: view.getUint32(pos + 12),
      mute: !!view.getUint8(pos + 16),
    }
  })
  return { masterFrames: view.getUint32(2), tracks }
}
export const endFrame = (t: Track) => t.startFrame + t.outFrame - t.inFrame
export const minLength = (r: Arrangement) => Math.max(...r.tracks.map(endFrame))
export function trimIn(start: Track, delta: number, flags: number) {
  if (!(flags & 8)) return { inFrame: start.inFrame + delta }
  // Keep the right edge fixed when the grant allows moving the entrance.
  const shift = clamp(delta, -Math.min(start.inFrame, start.startFrame), start.outFrame - start.inFrame - 1)
  return { inFrame: start.inFrame + shift, startFrame: start.startFrame + shift }
}

export function command(
  r: Arrangement,
  sources: Source[],
  license: License | undefined,
  slot: number,
  patch: Partial<Track> | 'reset' | number,
) {
  if (license?.fixed) throw Error('This original is locked. License a new arrangement to change it.')
  if (typeof patch === 'number') return { ...r, masterFrames: clamp(patch, minLength(r), MAX_FRAMES) }
  const old = r.tracks[slot],
    source = sources[slot]
  if (!old || !source) throw Error('Select a track.')
  const t = patch === 'reset' ? originalMix([source]).tracks[0]! : { ...old }
  if (patch !== 'reset') {
    if (patch.inFrame !== undefined)
      t.inFrame = clamp(
        patch.inFrame,
        Math.max(0, (patch.startFrame ?? t.startFrame) + t.outFrame - r.masterFrames),
        t.outFrame - 1,
      )
    if (patch.outFrame !== undefined)
      t.outFrame = clamp(
        patch.outFrame,
        t.inFrame + 1,
        Math.min(source.frames, r.masterFrames - t.startFrame + t.inFrame),
      )
    if (patch.startFrame !== undefined)
      t.startFrame = clamp(patch.startFrame, 0, r.masterFrames - t.outFrame + t.inFrame)
    if (patch.gainQ16 !== undefined) t.gainQ16 = clamp(patch.gainQ16, 0, 2 * UNITY)
    if (patch.mute !== undefined) t.mute = patch.mute
  }
  const flags = license ? (license.flags[slot] ?? 0) : 127
  for (const [bit, active, name] of [
    [4, t.inFrame !== 0 || t.outFrame !== source.frames, 'trim'],
    [8, t.startFrame !== 0, 'offset'],
    [16, t.gainQ16 !== UNITY, 'gain'],
    [32, t.mute || !t.gainQ16, 'mute'],
  ] as const)
    if (active && !(flags & bit)) throw Error('This part lacks ' + name + ' permission.')
  return {
    masterFrames: Math.max(r.masterFrames, endFrame(t)),
    tracks: r.tracks.map((track, i) => (i === slot ? t : track)),
  }
}
