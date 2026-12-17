import type { Stem } from './api'
import type { Arrangement } from '../orders/project'

export function blocked(stems: Stem[], mix: Arrangement) {
  return stems.flatMap(({ grant: g, title, artistName, frames }, i) => {
    const t = mix.tracks[i]!
    const needed = [
      true,
      true,
      t.inFrame !== 0 || t.outFrame !== frames,
      t.startFrame !== 0,
      t.gainQ16 !== 65536,
      t.mute || t.gainQ16 === 0,
    ]
    if (g.allowedFlags & 128) return [artistName + ' · ' + title + ' requires manual review.']
    return ['distribution', 'private source handoff', 'trim', 'offset', 'gain', 'mute']
      .filter((_, j) => needed[j] && !(g.allowedFlags & (1 << j)))
      .map((op) => artistName + ' · ' + title + ' does not allow ' + op + '.')
  })
}
