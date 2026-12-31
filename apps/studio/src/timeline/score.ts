import { encodeRecipe, getLimits, type Session } from '../audio/arrange'
import type { Saved } from '../catalog/arrangement'

export type Marker = { frame: number; kind: 'Scene' | 'Beat'; name: string }
export type Picture = { file: File; url: string; frames: number; markers: Marker[] }

export function timecode(frame: number) {
  const ms = Math.round(frame / 48)
  return [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':')
    + '.' + String(ms % 1000).padStart(3, '0')
}

// Keep a continuous quieter bed. A complementary layer fades out before
// speech and back in afterwards, using only the existing signed recipe.
export function duck(session: Session, start: number, end: number, percent: number, limits = getLimits()) {
  if (![start, end, percent].every(Number.isInteger) || start < 0 || end <= start || end > limits.frames ||
      percent < 1 || percent >= 100) throw Error('Choose a voiceover end after its start and a level from 1 to 99%.')
  const tracks = [...session.tracks]
  const clips = [...session.clips]
  const beds = new Map<number, number>()
  let changed = false
  for (const [index, c] of session.clips.entries()) {
    const track = session.tracks[c.track]!
    const length = c.to - c.from
    const left = start - c.start
    const right = c.start + length - end
    if (left >= length || right >= length || track.mute || !track.gain) continue
    const source = session.sources[c.source]!
    const allowed = source.listing?.grant.allowedFlags ?? 1023
    const layered = left > 0 || right > 0
    const shared = session.clips.some(other => other !== c && other.track === c.track)
    const required = 16 | (layered ? 4 | 256 : 0) | (right > 0 ? 8 : 0)
    if ((allowed & required) !== required)
      throw Error(source.name + ' · Signed terms block ducking. Check gain, trim, offset and layering rights.')
    const gain = Math.max(1, Math.round(track.gain * percent / 100))
    if (gain >= track.gain) throw Error(source.name + ' · Gain is already too low to duck.')
    changed = true
    if (!layered && !shared) {
      tracks[c.track] = { ...track, gain }
      continue
    }
    const rise = c.fadeIn ?? 0
    const fall = c.fadeOut ?? 0
    if ((left > 0 && (left <= rise + 1 || left > length - fall)) ||
        (right > 0 && (right <= fall + 1 || right > length - rise)))
      throw Error(source.name + ' · Move voiceover boundaries clear of existing fades and clip edges.')
    let bed = beds.get(c.track)
    if (bed === undefined) {
      bed = tracks.push({ ...track, gain, label: (track.label || source.name).slice(0, 500) + ' · Duck' }) - 1
      beds.set(c.track, bed)
    }
    clips[index] = { ...c, track: bed }
    if (!layered) continue
    const layer = tracks.push({ ...track, gain: track.gain - gain }) - 1
    if (left > 0) clips.push({ ...c, track: layer, to: c.from + left, fadeOut: Math.min(7200, left - rise - 1) })
    if (right > 0) clips.push({ ...c, track: layer, from: c.to - right, start: end, fadeIn: Math.min(12000, right - fall - 1) })
  }
  if (!changed) throw Error('Choose a range that overlaps audible music.')
  const used = tracks.filter((_, i) => clips.some(c => c.track === i))
  if (clips.length > limits.clips || used.length > limits.tracks)
    throw Error('Ducking needs more tracks or clips than this mix allows.')
  return { sources: session.sources, tracks: used, clips: clips.map(c => ({ ...c, track: used.indexOf(tracks[c.track]!) })) }
}

export function matchesScore(session: Session, order: Pick<Saved, 'ids' | 'recipe'>) {
  if (session.sources.length !== order.ids.length || session.sources.some((s,i) => s.listing?.id !== order.ids[i])) return false
  try {
    const bytes = encodeRecipe(session)
    return bytes.length === order.recipe.length && bytes.every((b,i) => b === order.recipe[i])
  } catch { return false }
}

export function exportCues(session: Session, picture: Picture, project: string, order?: Saved) {
  const items = order?.order?.purchase?.items ?? []
  const orderId = order?.order?.purchase?.orderId
  const sheet = {
    project, reference: picture.file.name, pictureFrames: picture.frames, sampleRate: 48000,
    notice: 'Editorial notes only. Verify the licensed WAV separately. Reference picture and original sound are excluded.',
    purchase: order ? { campaign: order.brief.label, ...(orderId && { orderId }), network: 'Stellar Testnet', transaction: order.txHash } : null,
    markers: picture.markers.map(m => ({ ...m, time: timecode(m.frame) })),
    cues: session.clips.map(c => {
      const source = session.sources[c.source]!
      const listing = source.listing
      const recording = listing?.grant.source ?? source.id
      const item = items.find(entry => entry.source === recording) ?? items[c.source]
      const durationFrames = c.to - c.from
      const end = c.start + durationFrames
      return { title: listing?.title ?? source.name, artist: listing?.artistName, listing: listing?.id,
        termsDigest: item?.terms, agreementDigest: item?.agreementDigest,
        payee: listing?.grant.payee ?? item?.payee, recording,
        inTime: timecode(c.start), outTime: timecode(end),
        duration: timecode(durationFrames), durationFrames,
        ...c, channel: session.tracks[c.track] }
    }).sort((a,b) => a.start - b.start),
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(sheet, null, 2)], { type: 'application/json' }))
  link.download = 'music-cues.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
