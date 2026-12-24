import { camelotForKey } from './musicalKeys'
import type { Stem } from './api'
import { selectionWarnings } from './rules'
import type { Arrangement, Track } from '../orders/project'

const PERMISSION_NAMES = [
  'distribution',
  'private source handoff',
  'trim',
  'offset',
  'gain',
  'mute',
  'recut',
] as const

export interface CompatibilityContext {
  anchors: readonly Stem[]
  requiredFlags: number
  otherSelected?: readonly Stem[] | undefined
  payer?: string | undefined
}

export interface CompatibilityScore {
  stem: Stem
  overall: number
  tempoScore: number
  keyScore: number
  legalScore: number
  legalCompatible: boolean
  missingFlags: number
  missingLabels: string[]
  manualReview: boolean
  conflictWarning: string | null
  tempoNote: string
  keyNote: string
  legalNote: string
  reasons: string[]
}

export interface ConflictReplacementGroup {
  slot: number
  stem: Stem
  reasons: string[]
  requiredFlags: number
  replacements: CompatibilityScore[]
}

export function parseCamelot(input?: string | null): { number: number; letter: 'A' | 'B' } | null {
  const code = camelotForKey(input)
  if (!code) return null
  // The alias table returns only canonical Camelot codes (1A through 12B).
  return { number: Number(code.slice(0, -1)), letter: code.slice(-1) as 'A' | 'B' }
}

export function camelotDistance(keyA?: string | null, keyB?: string | null): number | null {
  const a = parseCamelot(keyA)
  const b = parseCamelot(keyB)
  if (!a || !b) return null
  const rawDiff = Math.abs(a.number - b.number)
  const numDist = Math.min(rawDiff, 12 - rawDiff)
  const modeDiff = a.letter === b.letter ? 0 : 1
  return numDist + modeDiff
}

function hasTempo(bpm?: number | null): bpm is number {
  return (bpm ?? 0) > 0
}

export function scoreTempo(bpmA?: number | null, bpmB?: number | null): { score: number; note: string } {
  if (!hasTempo(bpmA) || !hasTempo(bpmB)) {
    return { score: 70, note: 'Tempo unset' }
  }
  const delta = (ref: number) => Math.abs(ref - bpmB) / Math.max(ref, bpmB)
  const direct = delta(bpmA)
  const bestDelta = Math.min(direct, delta(bpmA / 2), delta(bpmA * 2))
  const ratio = bestDelta !== direct
  const score = Math.max(0, Math.min(100, Math.round(100 * (1 - (bestDelta - 0.02) / 0.23))))

  let note: string
  if (direct === 0) {
    note = 'Exact tempo'
  } else if (bestDelta <= 0.02) {
    note = ratio ? 'Half/double-time match' : 'Close tempo'
  } else if (score >= 70) {
    note = ratio ? 'Half/double-time match' : 'Near tempo'
  } else {
    note = 'Tempo gap'
  }
  return { score, note }
}

export function scoreKey(
  keyA?: string | null,
  keyB?: string | null,
): { score: number; distance: number | null; note: string } {
  const camA = camelotForKey(keyA)
  const camB = camelotForKey(keyB)
  const distance = camelotDistance(keyA, keyB)
  if (distance === null) {
    return { score: 70, distance: null, note: 'Key unset' }
  }
  if (distance === 0) {
    return { score: 100, distance, note: `Same key (${camB})` }
  }
  if (distance === 1) {
    return { score: 92, distance, note: `Harmonic match (${camB})` }
  }
  if (distance === 2) {
    return { score: 72, distance, note: `Near key (${camB})` }
  }
  return { score: 40, distance, note: `Key clash (${camB} vs ${camA})` }
}

export function requiredFlagsForSlot(track: Track, frames: number, recutsAllowed = false): number {
  let flags = 1 | 2
  if (track.inFrame !== 0 || track.outFrame !== frames) flags |= 4
  if (track.startFrame !== 0) flags |= 8
  if (track.gainQ16 !== 65_536) flags |= 16
  if (track.mute || track.gainQ16 === 0) flags |= 32
  if (recutsAllowed) flags |= 64
  return flags
}

export function missingPermissions(
  allowedFlags: number,
  requiredFlags: number,
): { mask: number; labels: string[]; manualReview: boolean } {
  const mask = requiredFlags & ~allowedFlags & 127
  const labels = PERMISSION_NAMES.filter((_, i) => mask & (1 << i))
  return {
    mask,
    labels,
    manualReview: Boolean(allowedFlags & 128),
  }
}

export function scoreCandidate(candidate: Stem, ctx: CompatibilityContext): CompatibilityScore {
  const tempoParts = ctx.anchors
    .filter((a) => hasTempo(a.bpm))
    .map((a) => scoreTempo(a.bpm, candidate.bpm))
  const tempoScore =
    tempoParts.length > 0
      ? Math.round(tempoParts.reduce((sum, p) => sum + p.score, 0) / tempoParts.length)
      : 70
  const tempoNote =
    tempoParts.length > 0
      ? tempoParts.reduce((best, p) => (p.score < best.score ? p : best), tempoParts[0]!).note
      : 'Tempo unset'

  const keyParts = ctx.anchors
    .filter((a) => Boolean(camelotForKey(a.musicalKey)))
    .map((a) => scoreKey(a.musicalKey, candidate.musicalKey))
  const keyScore =
    camelotForKey(candidate.musicalKey) && keyParts.length > 0
      ? Math.round(keyParts.reduce((sum, p) => sum + p.score, 0) / keyParts.length)
      : 70
  const keyNote =
    camelotForKey(candidate.musicalKey) && keyParts.length > 0
      ? keyParts.reduce((best, p) => (p.score < best.score ? p : best), keyParts[0]!).note
      : 'Key unset'

  const missing = missingPermissions(candidate.grant.allowedFlags, ctx.requiredFlags)
  let conflictWarning: string | null = null
  if (ctx.otherSelected) {
    const warnings = selectionWarnings([...ctx.otherSelected, candidate], ctx.payer)
    if (warnings.length > 0) {
      conflictWarning = warnings[0]!
    }
  }

  const legalCompatible = !missing.manualReview && missing.mask === 0 && conflictWarning === null
  const legalScore = legalCompatible ? 100 : 0
  const overall = Math.round(0.3 * tempoScore + 0.25 * keyScore + 0.45 * legalScore)

  let legalNote: string
  if (missing.manualReview) {
    legalNote = 'Requires manual review'
  } else if (missing.labels.length > 0) {
    legalNote = `Restricted: ${missing.labels.join(', ')}`
  } else if (conflictWarning) {
    legalNote = conflictWarning
  } else {
    legalNote = 'Permits all active edits'
  }

  return {
    stem: candidate,
    overall,
    tempoScore,
    keyScore,
    legalScore,
    legalCompatible,
    missingFlags: missing.mask,
    missingLabels: missing.labels,
    manualReview: missing.manualReview,
    conflictWarning,
    tempoNote,
    keyNote,
    legalNote,
    reasons: [tempoNote, keyNote, legalNote],
  }
}

export function rankCompanions(
  catalog: readonly Stem[],
  selected: readonly Stem[],
  slot: number,
  mix?: Arrangement,
  options?: {
    payer?: string | undefined
    recutsAllowed?: boolean | undefined
    requiredFlagsOverride?: number | undefined
    excludeSelected?: boolean | undefined
    limit?: number | undefined
  },
): CompatibilityScore[] {
  const current = selected[slot]
  const anchors = selected.filter((_, idx) => idx !== slot)
  const recutsAllowed = options?.recutsAllowed ?? false
  const requiredFlags =
    options?.requiredFlagsOverride ??
    (mix?.tracks[slot] && current
      ? requiredFlagsForSlot(mix.tracks[slot]!, current.frames, recutsAllowed)
      : 1 | 2 | (recutsAllowed ? 64 : 0))
  const excludeSelected = options?.excludeSelected ?? true

  const candidates = catalog.filter(
    (s) =>
      s.active !== false &&
      s.grant.slot === slot &&
      (!excludeSelected || !current || s.id !== current.id),
  )

  const scored = candidates.map((candidate) =>
    scoreCandidate(candidate, {
      anchors,
      requiredFlags,
      otherSelected: anchors,
      payer: options?.payer,
    }),
  )

  scored.sort((a, b) => {
    if (a.legalCompatible !== b.legalCompatible) return a.legalCompatible ? -1 : 1
    if (b.overall !== a.overall) return b.overall - a.overall
    const musicalDiff = b.tempoScore + b.keyScore - (a.tempoScore + a.keyScore)
    if (musicalDiff !== 0) return musicalDiff
    const priceDiff = BigInt(a.stem.grant.minPrice) - BigInt(b.stem.grant.minPrice)
    if (priceDiff < 0n) return -1
    if (priceDiff > 0n) return 1
    return a.stem.id.localeCompare(b.stem.id)
  })

  return options?.limit !== undefined ? scored.slice(0, options.limit) : scored
}

export function findConflictReplacements(
  catalog: readonly Stem[],
  selected: readonly Stem[],
  mix: Arrangement,
  options?: {
    payer?: string | undefined
    recutsAllowed?: boolean | undefined
    limit?: number | undefined
  },
): ConflictReplacementGroup[] {
  const recutsAllowed = options?.recutsAllowed ?? false
  const limit = options?.limit ?? 3
  const groups: ConflictReplacementGroup[] = []

  for (const [slot, stem] of selected.entries()) {
    const track = mix.tracks[slot]
    if (!stem || !track) continue
    const requiredFlags = requiredFlagsForSlot(track, stem.frames, recutsAllowed)
    const missing = missingPermissions(stem.grant.allowedFlags, requiredFlags)
    if (!missing.manualReview && missing.mask === 0) continue

    const reasons = missing.manualReview
      ? [`${stem.artistName} · ${stem.title} requires manual review.`]
      : missing.labels.map((op) => `${stem.artistName} · ${stem.title} does not allow ${op}.`)

    const replacements = rankCompanions(catalog, selected, slot, mix, {
      payer: options?.payer,
      recutsAllowed,
      requiredFlagsOverride: requiredFlags,
      excludeSelected: true,
    })
      .filter((item) => item.legalCompatible)
      .slice(0, limit)

    groups.push({
      slot,
      stem,
      reasons,
      requiredFlags,
      replacements,
    })
  }

  return groups
}
