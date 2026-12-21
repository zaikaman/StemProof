import { encodeRecipe, getLimits, type Session, type Placement, type Channel } from '../audio/arrange'
import { RATE } from '../timeline/units'

export const formats = {
  commercial: '30-second commercial',
  social: '15-second social edit',
  bumper: 'Six-second bumper',
  instrumental: 'Instrumental',
  voiceover: 'Voiceover bed',
  ending: 'Alternate ending',
  clean: 'Clean version',
}
export type Format = keyof typeof formats
export const lengths: Partial<Record<Format, number>> = { commercial: 30, social: 15, bumper: 6 }

type Mix = { tracks: Channel[]; clips: Placement[]; frames: number; sources: string[] }
export function arrangeEdition(mix: Mix, format: Format, selected: number[], start: number, end: number) {
  const length = lengths[format]
  const timed = !!length || format === 'clean'
  const left = timed ? Math.round(start * RATE) : 0
  const right = length ? left + length * RATE : format === 'clean' ? Math.round(end * RATE) : mix.frames
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || left < 0 || right <= left || right > mix.frames)
    throw Error('Choose a range inside the master. For longer cuts, extend the mix before licensing.')
  if (['clean', 'instrumental'].includes(format) && !selected.length)
    throw Error('Select the recordings to silence.')
  const tracks = mix.tracks.map(t => format === 'voiceover' ? { ...t, gain: Math.round(t.gain / 2) } : { ...t })
  const clips: Placement[] = []
  function keep(c: Placement, a: number, b: number) {
    const first = Math.max(a, c.start)
    const last = Math.min(b, c.start + c.to - c.from)
    if (last <= first) return
    const from = c.from + first - c.start
    const to = from + last - first
    const fadeIn = from === c.from ? Math.min(c.fadeIn ?? 0, to - from - 1) : 0
    // Leave repeats and transitions outside the final two seconds untouched.
    const ending = format === 'ending' ? Math.max(0, last - (mix.frames - 2 * RATE)) : 0
    const fadeOut = Math.min(to - from - fadeIn - 1, Math.max(ending, to === c.to ? c.fadeOut ?? 0 : 0))
    clips.push({ ...c, from, to, fadeIn, fadeOut, start: first - (length ? left : 0) })
  }
  for (const c of mix.clips) {
    if (format === 'instrumental' && selected.includes(c.source)) tracks[c.track]!.mute = true
    if (format === 'clean' && selected.includes(c.source)) {
      keep(c, 0, left)
      keep(c, right, mix.frames)
    } else keep(c, length ? left : 0, length ? right : mix.frames)
  }
  const frames = length ? right - left : mix.frames
  // The signed purchase still covers every source, even outside the window.
  mix.sources.forEach((_, source) => {
    if (clips.some(c => c.source === source)) return
    const c = mix.clips.find(c => c.source === source)!
    tracks[c.track]!.mute = true
    clips.push({ ...c, start: 0, to: Math.min(c.to, c.from + frames), fadeIn: 0, fadeOut: 0 })
  })
  if (!clips.some(c => !tracks[c.track]!.mute && tracks[c.track]!.gain))
    throw Error('This would silence every recording. Change the selection.')
  const bytes = encodeRecipe({ sources: mix.sources, tracks, clips })
  bytes[1] = 1
  new DataView(bytes.buffer).setUint32(2, frames)
  return bytes
}

export const editRights = [
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain and fades'],
  [32, 'Mute'],
  [64, 'Recut'],
  [256, 'Repeat or layer'],
  [512, 'Pan'],
] as const
export function requiredEdits(session: Session, index: number, frames = session.sources[index]!.frames) {
  return editFlags(session, index, frames)
}
function editFlags(session: Pick<Session, 'tracks' | 'clips'>, index: number, frames: number) {
  const clips = session.clips.filter((c) => c.source === index)
  let flags = clips.length > 1 ? 259 : 3
  for (const c of clips) {
    const t = session.tracks[c.track]!
    if (c.from || c.to !== frames) flags |= 4
    if (c.start) flags |= 8
    if (t.gain !== getLimits().unity || c.fadeIn || c.fadeOut) flags |= 16
    if (t.mute || !t.gain) flags |= 32
    if (t.pan) flags |= 512
  }
  return flags
}
export function decodeMix(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const tracks = Array.from({ length: bytes[7]! }, (_, i) => {
    const at = 10 + i * 7
    return { gain: view.getUint32(at), pan: view.getInt16(at + 4), mute: !!bytes[at + 6] }
  })
  const clips = Array.from({ length: view.getUint16(8) }, (_, i) => {
    const at = 10 + 7 * tracks.length + i * (bytes[0] === 3 ? 22 : 14)
    return {
      source: bytes[at]!,
      track: bytes[at + 1]!,
      from: view.getUint32(at + 2),
      to: view.getUint32(at + 6),
      start: view.getUint32(at + 10),
      ...(bytes[0] === 3 ? { fadeIn: view.getUint32(at + 14), fadeOut: view.getUint32(at + 18) } : {}),
    }
  })
  return { tracks, clips }
}

export function editionBlockers(candidate: Uint8Array, lengths: number[], terms: { flags: number }[], names: string[]) {
  const mix = decodeMix(candidate)
  return terms.flatMap((term, i) => {
    const missing = (editFlags(mix, i, lengths[i]!) | 64) & ~term.flags
    const edits = editRights.filter(([bit]) => bit & missing).map(([, name]) => name)
    return edits.length ? [(names[i] || 'Recording ' + (i + 1)) + ' · ' + edits.join(', ')] : []
  })
}
