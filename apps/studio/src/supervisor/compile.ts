import { getLimits, type Session } from '../audio/arrange'
import { RATE } from '../timeline/units'
import { validate } from './selection'
export type Edit = { clip: number; operation: 'start' | 'fadeIn' | 'fadeOut' | 'trackPercent'; value: number }
export function compile(current: Session, changes: Edit[]) {
  const tracks = current.tracks.map((t) => ({ ...t }))
  const clips = current.clips.map((c) => ({ ...c }))
  const touched = new Set<string>()
  for (const { clip, operation, value } of changes) {
    const c = clips[clip - 1]
    if (!Number.isInteger(clip) || !c || !Number.isFinite(value) || value < 0 || value > 120)
      throw Error('The proposed edit is outside the session.')
    const key = operation + (operation === 'trackPercent' ? c.track : clip)
    if (touched.has(key)) throw Error('Conflicting edits. Specify one value per control.')
    touched.add(key)
    if (operation === 'trackPercent') tracks[c.track]!.gain = Math.round((value * getLimits().unity) / 100)
    else if (operation === 'start' || operation === 'fadeIn' || operation === 'fadeOut')
      c[operation] = Math.round(value * RATE)
    else throw Error('Unsupported change.')
  }
  const next = { sources: current.sources, tracks, clips }
  validate(next)
  return next
}
