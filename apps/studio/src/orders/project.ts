import { encodeArrangement } from '../timeline/recipe'
import { BindingError, checkRecipe } from '@stemproof/generated/stemproof.js'
export type Source = { digest: string; frames: number }
export type Track = { inFrame: number; outFrame: number; startFrame: number; gainQ16: number; mute: boolean }
export type Arrangement = { masterFrames: number; tracks: Track[] }
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(32)))
export function originalMix(sources: Source[]): Arrangement {
  return {
    masterFrames: Math.max(...sources.map((s) => s.frames)),
    tracks: sources.map(({ frames }) => ({
      inFrame: 0,
      outFrame: frames,
      startFrame: 0,
      gainQ16: 65_536,
      mute: false,
    })),
  }
}

/** Replace one slot's track with default bounds while preserving all untouched slots. */
export function replaceTrack(arrangement: Arrangement, slot: number, nextFrames: number): Arrangement {
  if (!Number.isInteger(slot) || slot < 0 || slot >= arrangement.tracks.length) {
    throw new Error('Invalid track slot.')
  }
  if (!Number.isInteger(nextFrames) || nextFrames <= 0) {
    throw new Error('Invalid track frame count.')
  }
  const tracks = arrangement.tracks.map((track, i) =>
    i === slot
      ? {
          inFrame: 0,
          outFrame: nextFrames,
          startFrame: 0,
          gainQ16: 65_536,
          mute: false,
        }
      : { ...track },
  )
  const requiredMaster = Math.max(
    arrangement.masterFrames,
    ...tracks.map((t) => t.startFrame + t.outFrame - t.inFrame),
  )
  return {
    masterFrames: requiredMaster,
    tracks,
  }
}

export function encodeRecipe(masterFrames: number, tracks: Track[], sources: Source[]): string {
  if (tracks.length !== 3 || sources.length !== 3) throw new Error('Select all three tracks.')
  const bytes = encodeArrangement({ masterFrames, tracks }, 0)
  // The preview allows all edits. Checkout applies the selected grants.
  try {
    checkRecipe(
      bytes,
      Uint32Array.from(sources, (s) => s.frames),
      new Uint32Array([63, 63, 63]),
    )
  } catch (error) {
    if (error instanceof BindingError) error.free()
    throw new Error('Each track must fit its source and the master. Check trim, start and gain.')
  }
  return hex(bytes)
}
