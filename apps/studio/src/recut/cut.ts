import type { Arrangement } from '../orders/project'
import { RATE } from '../timeline/units'

export const SIX_SECONDS = RATE * 6

// Intersect half-open master intervals first, then translate each left edge
// back into the original recording. Never round through seconds.
export function cut(original: Arrangement, start: number, end: number): Arrangement {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > original.masterFrames || end <= start)
    throw Error('Choose a nonempty range of whole frames inside the original master.')
  const masterFrames = end - start
  const tracks = original.tracks.map(t => {
    const left = Math.max(t.startFrame, start)
    const right = Math.min(t.startFrame + t.outFrame - t.inFrame, end)
    if (right <= left) {
      // A v1 recipe cannot omit a slot or use a zero-length source. Retain
      // as much as fits. The rights check must allow mute and any trim.
      return { ...t, startFrame: 0, outFrame: Math.min(t.outFrame, t.inFrame + masterFrames), mute: true }
    }
    const inFrame = t.inFrame + left - t.startFrame
    return { ...t, inFrame, outFrame: inFrame + right - left, startFrame: left - start }
  })
  return { masterFrames, tracks }
}
