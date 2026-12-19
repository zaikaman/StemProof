import { parts, type Stem } from '../catalog/api'
import { replaceTrack } from '../orders/project'
import type { Project } from './store'

export function availableStem(
  stemIds: readonly string[],
  catalog: readonly Stem[],
): Array<Stem | undefined> {
  return stemIds.map((id, slot) =>
    catalog.find((stem) => stem.id === id && stem.grant.slot === slot && stem.active !== false),
  )
}

export function missingSlots(stemIds: readonly string[], catalog: readonly Stem[]) {
  const available = availableStem(stemIds, catalog)
  return available.flatMap((stem, slot) => (stem ? [] : [slot]))
}

export function resolveStems(stemIds: readonly string[], catalog: readonly Stem[]) {
  const available = availableStem(stemIds, catalog)
  const missing = available.flatMap((stem, slot) => (stem ? [] : [slot]))
  if (missing.length) {
    throw Error('The saved ' + missing.map((slot) => parts[slot]).join(' and ') + ' recording is unavailable.')
  }
  return available as Stem[]
}

/** Replace only the selected slots and keep every untouched track edit. */
export function replaceMissingStems(project: Project, replacements: Partial<Record<number, Stem>>): Project {
  let arrangement = project.arrangement
  const stemIds = project.stemIds.map((id, slot) => {
    const replacement = replacements[slot]
    if (!replacement) return id
    if (replacement.grant.slot !== slot) throw Error('Choose a ' + parts[slot] + ' recording for the ' + parts[slot] + ' slot.')
    if (project.stemIds.some((existing, other) => other !== slot && existing === replacement.id)) {
      throw Error('Choose a different recording for the ' + parts[slot] + ' slot.')
    }
    arrangement = replaceTrack(arrangement, slot, replacement.frames)
    return replacement.id
  })
  return { ...project, arrangement, stemIds: [stemIds[0]!, stemIds[1]!, stemIds[2]!] }
}
