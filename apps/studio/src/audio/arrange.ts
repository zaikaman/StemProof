import { BindingError, arrangementLimits, importRecording as decode, ingestAudio } from '@stemproof/generated/stemproof.js'

export type Recording = {
  purchase?: { txHash: string; flags: number; until: number; artist: string }
  listing?: import('../catalog/arrangement').Listing
  name: string
  channels: number
  frames: number
  pcm: Uint8Array
  id: string
}
export type Channel = { label?: string; gain: number; pan: number; mute: boolean }
export type Placement = {
  fadeIn?: number
  fadeOut?: number
  label?: string
  source: number
  track: number
  start: number
  from: number
  to: number
}
export type Session = { sources: Recording[]; tracks: Channel[]; clips: Placement[] }
type Limits = Record<'sources' | 'tracks' | 'clips' | 'bytes' | 'frames' | 'unity' | 'pan', number>
let cached: Limits | undefined
export const getLimits = (): Limits => (cached ??= JSON.parse(arrangementLimits()) as Limits)
export const channel = (): Channel => ({ gain: getLimits().unity, pan: 0, mute: false })
export const duration = (s: Pick<Session, 'clips'>) => Math.max(0, ...s.clips.map((c) => c.start + c.to - c.from))

export async function importRecording(file: File): Promise<Recording> {
  if (file.size > getLimits().bytes) throw Error('This recording exceeds the import limit.')
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)

  try {
    const { digest, channels, frames, offset } = JSON.parse(decode(bytes))
    const pcm = new Uint8Array(buffer.slice(offset, offset + frames * channels * 2))
    return { id: digest, name: file.name, channels, frames, pcm }
  } catch (err) {
    if (err instanceof BindingError) err.free()
    try {
      const ingested = ingestAudio(bytes, false)
      try {
        const { digest, channels, frames, offset } = JSON.parse(ingested.info)
        const wav = ingested.takeWav()
        const pcm = wav.slice(offset, offset + frames * channels * 2)
        return { id: digest, name: file.name, channels, frames, pcm }
      } catch (inner) {
        ingested.free()
        throw inner
      }
    } catch (inner) {
      if (inner instanceof BindingError) inner.free()
      throw Error('Choose a valid WAV, FLAC or AIFF recording up to 120 seconds (or convert MP3/OGG/AAC in Publish).')
    }
  }
}

export function pack(s: Session) {
  const size = s.sources.reduce((sum, source) => sum + source.pcm.length, 0)
  if (
    size > getLimits().bytes ||
    s.sources.length > getLimits().sources ||
    s.tracks.length > getLimits().tracks ||
    s.clips.length > getLimits().clips
  )
    throw Error('This mix is too large. Remove a recording or clip and try again.')
  const packed = new Uint8Array(1 + size + 5 * s.sources.length)
  const data = new DataView(packed.buffer)
  packed[0] = s.sources.length
  let offset = 1
  for (const source of s.sources) {
    packed[offset++] = source.channels
    data.setUint32(offset, source.pcm.length, true)
    packed.set(source.pcm, offset + 4)
    offset += 4 + source.pcm.length
  }
  return { packed, recipe: encodeRecipe(s) }
}

export function encodeRecipe(s: Pick<Session, 'tracks' | 'clips'> & { sources: readonly unknown[] }) {
  const fades = s.clips.some((c) => c.fadeIn || c.fadeOut)
  const recipe = new Uint8Array(10 + 7 * s.tracks.length + (fades ? 22 : 14) * s.clips.length)
  const v = new DataView(recipe.buffer)
  recipe[0] = fades ? 3 : 2
  v.setUint32(2, duration(s))
  recipe[6] = s.sources.length
  recipe[7] = s.tracks.length
  v.setUint16(8, s.clips.length)
  let offset = 10
  for (const t of s.tracks) {
    v.setUint32(offset, t.gain)
    v.setInt16(offset + 4, t.pan)
    recipe[offset + 6] = Number(t.mute)
    offset += 7
  }
  for (const c of s.clips) {
    recipe[offset++] = c.source
    recipe[offset++] = c.track
    const ramp = [c.fadeIn ?? 0, c.fadeOut ?? 0]
    if ((c.fadeIn ?? 0) + (c.fadeOut ?? 0) >= c.to - c.from) throw Error('Shorten the fades or extend the clip.')
    for (const n of [c.from, c.to, c.start, ...(fades ? ramp : [])]) {
      if (!Number.isInteger(n) || n < 0 || n > getLimits().frames) throw Error('Check the clip times.')
      v.setUint32(offset, n)
      offset += 4
    }
  }
  return recipe
}
