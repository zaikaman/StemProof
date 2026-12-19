import { BindingError, checkRecipe } from '@stemproof/generated/stemproof.js'
import type { Arrangement, Track } from '../orders/project'
import { encodeArrangement } from '../timeline/recipe'
import { cut, SIX_SECONDS } from './cut'

export type RecutSlot = {
  flags: number
  frames: number
  label: string
}

export type RecutEligibility = {
  allowed: boolean
  blockers: string[]
}

const operations: [number, string][] = [
  [1, 'distribution'],
  [2, 'source handoff'],
  [4, 'trim'],
  [8, 'entrance offset'],
  [16, 'gain'],
  [32, 'mute'],
  [64, 'recut'],
]

function requiredFlags(track: Track | undefined, frames: number) {
  if (!track) return 0
  let flags = 1 | 64
  if (track.inFrame !== 0 || track.outFrame !== frames) flags |= 4
  if (track.startFrame !== 0) flags |= 8
  if (track.gainQ16 !== 65536) flags |= 16
  if (track.mute || track.gainQ16 === 0) flags |= 32
  return flags
}

/**
 * A grant can include the recut bit and still block the actual six-second cut
 * because cutting from a full-length source needs Trim. Validate the exact
 * arrangement and the same Rust recipe checker used before checkout/export.
 */
export function recutEligibility(mix: Arrangement | undefined, slots: readonly RecutSlot[]): RecutEligibility {
  if (!mix || slots.length !== 3 || mix.tracks.length !== 3) {
    return { allowed: false, blockers: ['Load all three recordings before checking recuts.'] }
  }
  if (!Number.isInteger(mix.masterFrames) || mix.masterFrames < SIX_SECONDS) {
    return { allowed: false, blockers: ['The mix must last at least six seconds to make a 6s recut.'] }
  }
  let cutMix: Arrangement
  try {
    cutMix = cut(mix, 0, SIX_SECONDS)
  } catch (error) {
    return { allowed: false, blockers: [error instanceof Error ? error.message : 'Choose a valid six-second cut.'] }
  }
  const blockers: string[] = []
  for (const [slot, grant] of slots.entries()) {
    const name = grant.label || 'Track ' + (slot + 1)
    if (grant.flags & 128) blockers.push(name + ': manual review is required.')
    const required = requiredFlags(cutMix.tracks[slot], grant.frames)
    const missing = required & ~grant.flags
    for (const [bit, operation] of operations) {
      if (missing & bit) blockers.push(name + ': ' + operation + ' is locked for a 6s recut.')
    }
  }
  try {
    checkRecipe(
      encodeArrangement(cutMix, 1),
      Uint32Array.from(slots, (slot) => slot.frames),
      Uint32Array.from(slots, (slot) => slot.flags & 127),
    )
  } catch (error) {
    let code = 'INVALID_RECIPE'
    if (error instanceof BindingError) {
      code = error.code
      error.free()
    }
    if (!blockers.length) {
      blockers.push(
        code === 'PERMISSION_DENIED'
          ? 'The signed grants do not allow this 6s cut.'
          : 'The signed arrangement does not allow this 6s cut.',
      )
    }
  }
  return { allowed: blockers.length === 0, blockers }
}
