import { readFileSync } from 'node:fs'
import { Buffer } from 'buffer'
import { beforeAll, describe, expect, test } from 'vitest'
import { importMono, initSync } from '@stemproof/generated/stemproof.js'
import { Keypair, StrKey } from '@stemproof/stellar'
import seeds from '../../fixtures/catalog.json'
import {
  analyzeAudio,
  computeRmsEnergy,
  estimateBpm,
  estimateKey,
} from '../../apps/studio/src/catalog/audioAnalysis'
import {
  camelotDistance,
  findConflictReplacements,
  missingPermissions,
  parseCamelot,
  rankCompanions,
  requiredFlagsForSlot,
  scoreCandidate,
  scoreKey,
  scoreTempo,
} from '../../apps/studio/src/catalog/compatibility'
import type { Stem } from '../../apps/studio/src/catalog/api'
import { originalMix } from '../../apps/studio/src/orders/project'
import { TESTNET } from '../../packages/stellar/src/deployment'
import {
  CANONICAL_SAMPLE_RATE,
  generateCanonicalMonoWav,
  generateRhythmicMonoWav,
} from '../setup/audio-fixtures'

function wavToPcm(wav: Uint8Array): Int16Array {
  const view = new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44)
  const out = new Int16Array(view.byteLength / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = view.getInt16(i * 2, true)
  }
  return out
}

function synthesizeTriadPcm(freqsHz: readonly number[], durationSeconds = 3, amplitude = 0.4): Int16Array {
  const frames = Math.round(durationSeconds * CANONICAL_SAMPLE_RATE)
  const pcm = new Int16Array(frames)
  const scale = (amplitude * 32767) / freqsHz.length
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (const f of freqsHz) {
      sum += Math.sin((2 * Math.PI * i * f) / CANONICAL_SAMPLE_RATE)
    }
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round(sum * scale)))
  }
  return pcm
}

function makeSeedStems(): Stem[] {
  return seeds.map((seed, index) => {
    const { audio: audioPath, ...metadata } = seed
    const { frames } = JSON.parse(importMono(readFileSync('fixtures/' + audioPath))) as { frames: number }
    return {
      ...metadata,
      id: `seed-${index}`,
      seeded: true,
      active: true,
      frames,
      durationSeconds: Number((frames / 48_000).toFixed(2)),
    }
  })
}

function makeCustomStem(
  overrides: Omit<Partial<Stem>, 'grant'> & {
    slot: number
    id: string
    allowedFlags?: number
    payee?: string
    grant?: { source?: string; minPrice?: string }
  },
): Stem {
  const signer = Keypair.random()
  const payee = overrides.payee ?? signer.publicKey()
  const musician = Buffer.from(StrKey.decodeEd25519PublicKey(payee)).toString('hex')
  const base = seeds[0]!
  return {
    id: overrides.id,
    seeded: false,
    active: overrides.active ?? true,
    frames: overrides.frames ?? 720_000,
    durationSeconds: 15,
    title: overrides.title ?? `Stem ${overrides.id}`,
    artistName: overrides.artistName ?? 'Session Player',
    genre: overrides.genre ?? 'Electronic',
    bpm: overrides.bpm === undefined ? 120 : overrides.bpm,
    musicalKey: overrides.musicalKey === undefined ? 'A minor' : overrides.musicalKey,
    energy: overrides.energy ?? 0.7,
    tags: overrides.tags ?? ['test'],
    agreement: base.agreement,
    grantSignature: overrides.grantSignature ?? 'ab'.repeat(64),
    grant: {
      networkId: TESTNET.networkId,
      checkout: TESTNET.checkout,
      nativeSac: TESTNET.nativeSac,
      slot: overrides.slot,
      musician,
      payee,
      source: overrides.grant?.source ?? `${overrides.id.replace(/[^a-f0-9]/gi, '').padEnd(64, '0').slice(0, 64)}`,
      minPrice: overrides.grant?.minPrice ?? '25000000',
      allowedFlags: overrides.allowedFlags ?? 127,
      useCode: 1,
      validFrom: base.grant.validFrom,
      validUntil: base.grant.validUntil,
      agreementDigest: base.grant.agreementDigest,
    },
  }
}

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

test('tempo tolerances include two percent and floor gaps at a quarter', () => {
  expect(scoreTempo(98, 100)).toEqual({ score: 100, note: 'Close tempo' })
  expect(scoreTempo(49, 100)).toEqual({ score: 100, note: 'Half/double-time match' })
  expect(scoreTempo(75, 100)).toEqual({ score: 0, note: 'Tempo gap' })
  expect(scoreTempo(0, 120)).toEqual({ score: 70, note: 'Tempo unset' })
  expect(scoreTempo(120, 0)).toEqual({ score: 70, note: 'Tempo unset' })
})

test('invalid anchors do not dilute musical matches or invent metadata', () => {
  const anchors = [
    makeCustomStem({ slot: 0, id: 'a', bpm: 0, musicalKey: '13A' }),
    makeCustomStem({ slot: 1, id: 'b', bpm: 120, musicalKey: '12A' }),
  ]
  const ctx = { anchors, requiredFlags: 3 }
  const candidate = makeCustomStem({ slot: 2, id: 'c', bpm: 120, musicalKey: '1A' })
  expect(scoreCandidate(candidate, ctx)).toMatchObject({
    tempoScore: 100, tempoNote: 'Exact tempo', keyScore: 92, keyNote: 'Harmonic match (1A)',
  })
  expect(scoreCandidate({ ...candidate, bpm: -1, musicalKey: '1A extra' }, ctx)).toMatchObject({
    tempoScore: 70, tempoNote: 'Tempo unset', keyScore: 70, keyNote: 'Key unset',
  })
})

test('rank by exact stroops above safe integer range then by ID regardless of catalog order', () => {
  const stem = (id: string, minPrice: string) => makeCustomStem({ id, slot: 0, grant: { minPrice } })
  const catalog = [stem('a', '9007199254740993'), stem('c', '9007199254740992'), stem('b', '9007199254740992')]
  for (const rows of [catalog, [...catalog].reverse()]) {
    expect(rankCompanions(rows, [], 0, undefined).map(row => row.stem.id)).toEqual(['b', 'c', 'a'])
  }
})

describe('local DSP audioAnalysis', () => {
  test('detects BPM deterministically across 90, 120, 140, and 170 BPM rhythmic fixtures', () => {
    for (const targetBpm of [90, 120, 140, 170]) {
      const pcm = wavToPcm(generateRhythmicMonoWav(8, targetBpm, 220))
      const first = estimateBpm(pcm)
      const second = estimateBpm(pcm)
      expect(first).toEqual(second)
      expect(first.bpm, `target=${targetBpm}`).not.toBeNull()
      expect(Math.abs(first.bpm! - targetBpm), `target=${targetBpm} got=${first.bpm}`).toBeLessThanOrEqual(2)
      expect(first.confidence).toBeGreaterThan(0.5)
    }
  })

  test('returns null BPM/key and zero energy on silence and null BPM on steady sine', () => {
    const silence = new Int16Array(CANONICAL_SAMPLE_RATE * 2)
    expect(analyzeAudio(silence)).toEqual({
      bpm: null,
      bpmConfidence: 0,
      musicalKey: null,
      camelot: null,
      keyConfidence: 0,
      energy: 0,
      durationSeconds: 2,
    })

    const steady = wavToPcm(generateCanonicalMonoWav(3, 220, 0.4))
    expect(estimateBpm(steady).bpm).toBeNull()
  })

  test('detects Krumhansl-Schmuckler musical key and Camelot code on synthesized triads', () => {
    // A minor: A3 (220), C4 (261.63), E4 (329.63)
    const aMinor = estimateKey(synthesizeTriadPcm([220, 261.63, 329.63]))
    expect(aMinor.musicalKey).toBe('A minor')
    expect(aMinor.camelot).toBe('8A')
    expect(aMinor.confidence).toBeGreaterThan(0.2)

    // C major: C4 (261.63), E4 (329.63), G4 (392.00)
    const cMajor = estimateKey(synthesizeTriadPcm([261.63, 329.63, 392.0]))
    expect(cMajor.musicalKey).toBe('C major')
    expect(cMajor.camelot).toBe('8B')

    // D minor: D4 (293.66), F4 (349.23), A4 (440.00)
    const dMinor = estimateKey(synthesizeTriadPcm([293.66, 349.23, 440.0]))
    expect(dMinor.musicalKey).toBe('D minor')
    expect(dMinor.camelot).toBe('7A')

    // E minor: E4 (329.63), G4 (392.00), B4 (493.88)
    const eMinor = estimateKey(synthesizeTriadPcm([329.63, 392.0, 493.88]))
    expect(eMinor.musicalKey).toBe('E minor')
    expect(eMinor.camelot).toBe('9A')
  })

  test('computes monotonic RMS energy in [0, 1]', () => {
    const quiet = wavToPcm(generateCanonicalMonoWav(1, 220, 0.1))
    const loud = wavToPcm(generateCanonicalMonoWav(1, 220, 0.45))
    const quietEnergy = computeRmsEnergy(quiet)
    const loudEnergy = computeRmsEnergy(loud)
    expect(quietEnergy).toBeGreaterThan(0)
    expect(loudEnergy).toBeGreaterThan(quietEnergy)
    expect(loudEnergy).toBeLessThanOrEqual(1)
  })
})

describe('musical and legal compatibility engine', () => {
  test('computes Camelot wheel distances and tempo/key subscores accurately', () => {
    expect(parseCamelot('A minor')).toEqual({ number: 8, letter: 'A' })
    expect(parseCamelot('8B')).toEqual({ number: 8, letter: 'B' })
    expect(camelotDistance('A minor', 'A minor')).toBe(0)
    expect(camelotDistance('A minor', 'C major')).toBe(1) // 8A <-> 8B relative major/minor
    expect(camelotDistance('C# minor', 'Ab minor')).toBe(1) // 12A <-> 1A circular wrap
    expect(camelotDistance('A minor', 'G minor')).toBe(2) // 8A <-> 6A
    expect(camelotDistance('A minor', 'Eb minor')).toBe(6) // 8A <-> 2A
    expect(camelotDistance('A minor', null)).toBeNull()

    expect(scoreTempo(120, 120).score).toBe(100)
    expect(scoreTempo(120, 122).score).toBe(100) // <= 2%
    expect(scoreTempo(120, 60).score).toBe(100) // half-time
    expect(scoreTempo(60, 120).score).toBe(100) // double-time
    expect(scoreTempo(120, 160).score).toBe(0) // 25% diff -> 0
    expect(scoreTempo(120, 150).score).toBe(22) // 20% diff -> linear decay
    expect(scoreTempo(120, 136).score).toBeGreaterThan(40)
    expect(scoreTempo(120, null).score).toBe(70)

    expect(scoreKey('A minor', 'A minor').score).toBe(100)
    expect(scoreKey('A minor', 'C major').score).toBe(92)
    expect(scoreKey('A minor', 'G minor').score).toBe(72)
    expect(scoreKey('A minor', 'Eb minor').score).toBe(40)
    expect(scoreKey('A minor', null).score).toBe(70)
  })

  test('computes joint compatibility formula and separates hard legal conflicts', () => {
    const catalog = makeSeedStems()
    const drums = catalog[0]! // 120 BPM, A minor
    const warmSub = catalog[1]! // 120 BPM, A minor, flags 127
    const lockedGain = catalog[3]! // 118 BPM, C major, flags 111 (bit 16 gain unset)
    const keys = catalog[2]! // 120 BPM, A minor

    const mix = originalMix([
      { digest: drums.grant.source, frames: drums.frames },
      { digest: lockedGain.grant.source, frames: lockedGain.frames },
      { digest: keys.grant.source, frames: keys.frames },
    ])
    mix.tracks[1]!.gainQ16 = 70_000

    const required = requiredFlagsForSlot(mix.tracks[1]!, lockedGain.frames, false)
    expect(required).toBe(1 | 2 | 16)
    expect(missingPermissions(lockedGain.grant.allowedFlags, required).labels).toEqual(['gain'])

    const warmScore = scoreCandidate(warmSub, {
      anchors: [drums, keys],
      requiredFlags: required,
      otherSelected: [drums, keys],
    })
    expect(warmScore.legalCompatible).toBe(true)
    expect(warmScore.legalScore).toBe(100)
    expect(warmScore.tempoScore).toBe(100)
    expect(warmScore.keyScore).toBe(100)
    expect(warmScore.overall).toBe(100)

    const lockedScore = scoreCandidate(lockedGain, {
      anchors: [drums, keys],
      requiredFlags: required,
      otherSelected: [drums, keys],
    })
    expect(lockedScore.legalCompatible).toBe(false)
    expect(lockedScore.legalScore).toBe(0)
    expect(lockedScore.missingLabels).toEqual(['gain'])
    expect(lockedScore.overall).toBe(53)
    expect(warmScore.overall).toBeGreaterThan(lockedScore.overall)
  })

  test('detects gain conflict and ranks Warm Sub as top 1-click replacement', () => {
    const catalog = makeSeedStems()
    const drums = catalog[0]!
    const lockedGain = catalog[3]!
    const keys = catalog[2]!
    const altBass = makeCustomStem({
      id: 'alt-bass-distant',
      slot: 1,
      title: 'Distant Sub',
      bpm: 145,
      musicalKey: 'Eb minor',
      allowedFlags: 127,
    })

    const fullCatalog = [...catalog, altBass]
    const selected = [drums, lockedGain, keys]
    const mix = originalMix(selected.map((s) => ({ digest: s.grant.source, frames: s.frames })))
    mix.tracks[1]!.gainQ16 = 72_000

    const conflicts = findConflictReplacements(fullCatalog, selected, mix)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]!.slot).toBe(1)
    expect(conflicts[0]!.reasons).toEqual(['Devon · Locked Gain does not allow gain.'])
    const replacements = conflicts[0]!.replacements
    expect(replacements[0]!.stem.title).toBe('Warm Sub')
    expect(replacements[0]!.overall).toBe(100)
    expect(replacements.length).toBeLessThanOrEqual(3)
    expect(replacements.map((r) => r.stem.title)).toEqual(
      expect.arrayContaining(['Warm Sub', 'Roundhouse', 'Distant Sub']),
    )
    expect(replacements.find((r) => r.stem.title === 'Distant Sub')!.overall).toBeLessThan(80)
  })

  test('prevents replacements that would violate duplicate external payee or 3-self-owned checkout rules', () => {
    const payerKeypair = Keypair.random()
    const payer = payerKeypair.publicKey()
    const catalog = makeSeedStems()
    const selfDrums = makeCustomStem({ id: 'self-drums', slot: 0, payee: payer })
    const selfKeys = makeCustomStem({ id: 'self-keys', slot: 2, payee: payer })
    const selfBass = makeCustomStem({ id: 'self-bass', slot: 1, payee: payer, title: 'Self Bass' })
    const dupPayeeBass = makeCustomStem({
      id: 'dup-bass',
      slot: 1,
      payee: catalog[2]!.grant.payee,
      title: 'Duplicate Sofia Bass',
    })

    const selected = [selfDrums, catalog[3]!, selfKeys]
    const mix = originalMix(selected.map((s) => ({ digest: s.grant.source, frames: s.frames })))
    mix.tracks[1]!.gainQ16 = 72_000

    const ranked = rankCompanions([...catalog, selfBass, dupPayeeBass], selected, 1, mix, { payer })
    const selfBassScore = ranked.find((r) => r.stem.id === 'self-bass')!
    expect(selfBassScore.legalCompatible).toBe(false)
    expect(selfBassScore.conflictWarning).toMatch(/external paid stem/i)

    const conflicts = findConflictReplacements([...catalog, selfBass], selected, mix, { payer })
    expect(conflicts[0]!.replacements.some((r) => r.stem.id === 'self-bass')).toBe(false)
    expect(conflicts[0]!.replacements[0]!.stem.title).toBe('Warm Sub')

    // Duplicate external payee check when keys is external Sofia
    const withExtKeys = [selfDrums, catalog[3]!, catalog[2]!]
    const dupScore = scoreCandidate(dupPayeeBass, {
      anchors: [selfDrums, catalog[2]!],
      requiredFlags: 1 | 2 | 16,
      otherSelected: [selfDrums, catalog[2]!],
      payer,
    })
    expect(dupScore.legalCompatible).toBe(false)
    expect(dupScore.conflictWarning).toMatch(/different payees/i)
    expect(withExtKeys).toHaveLength(3)
  })

  test('degrades gracefully when stems lack BPM or musical key metadata', () => {
    const untagged = makeCustomStem({
      id: 'untagged-bass',
      slot: 1,
      title: 'Untagged Bass',
      bpm: null,
      musicalKey: null,
      allowedFlags: 127,
    })
    const anchor = makeCustomStem({ id: 'anchor-drums', slot: 0, bpm: 120, musicalKey: 'A minor' })
    const result = scoreCandidate(untagged, { anchors: [anchor], requiredFlags: 1 | 2 })
    expect(result.tempoScore).toBe(70)
    expect(result.keyScore).toBe(70)
    expect(result.legalScore).toBe(100)
    expect(result.overall).toBe(Math.round(0.3 * 70 + 0.25 * 70 + 0.45 * 100))
    expect(result.reasons).toContain('Tempo unset')
    expect(result.reasons).toContain('Key unset')
  })
})

describe('compatibility edge cases and tie breaking', () => {
  const track = (patch: Partial<{ inFrame: number; outFrame: number; startFrame: number; gainQ16: number; mute: boolean }> = {}) => ({
    inFrame: 0,
    outFrame: 480_000,
    startFrame: 0,
    gainQ16: 65_536,
    mute: false,
    ...patch,
  })

  test('returns exact tempo scores and notes at every boundary', () => {
    expect(scoreTempo(120, 120)).toEqual({ score: 100, note: 'Exact tempo' })
    expect(scoreTempo(120, 122)).toEqual({ score: 100, note: 'Close tempo' })
    expect(scoreTempo(100, 98)).toEqual({ score: 100, note: 'Close tempo' })
    expect(scoreTempo(120, 170)).toEqual({ score: 0, note: 'Tempo gap' })
    expect(scoreTempo(120, 60)).toEqual({ score: 100, note: 'Half/double-time match' })
    expect(scoreTempo(60, 120)).toEqual({ score: 100, note: 'Half/double-time match' })
    expect(scoreTempo(200, 95)).toEqual({ score: 87, note: 'Half/double-time match' })
    expect(scoreTempo(41, 45)).toEqual({ score: 70, note: 'Near tempo' })
    expect(scoreTempo(120, 150)).toEqual({ score: 22, note: 'Tempo gap' })
    for (const [a, b] of [
      [120, 0],
      [0, 120],
      [-120, 120],
      [120, -1],
      [undefined, 120],
      [120, undefined],
      [NaN, 120],
      [120, NaN],
    ] as Array<[number | undefined, number | undefined]>) {
      expect(scoreTempo(a, b), `${a}/${b}`).toEqual({ score: 70, note: 'Tempo unset' })
    }
  })

  test('returns exact key scores, distances and notes', () => {
    expect(scoreKey('A minor', 'A minor')).toEqual({ score: 100, distance: 0, note: 'Same key (8A)' })
    expect(scoreKey('A minor', 'C major')).toEqual({ score: 92, distance: 1, note: 'Harmonic match (8B)' })
    expect(scoreKey('A minor', 'G minor')).toEqual({ score: 72, distance: 2, note: 'Near key (6A)' })
    expect(scoreKey('A minor', 'Eb minor')).toEqual({ score: 40, distance: 6, note: 'Key clash (2A vs 8A)' })
    for (const [a, b] of [[null, 'A minor'], ['A minor', null], ['A minor', ''], ['xyz', 'A minor']] as Array<[string | null, string | null]>) {
      expect(scoreKey(a, b), `${a}/${b}`).toEqual({ score: 70, distance: null, note: 'Key unset' })
    }
    expect(parseCamelot(null)).toBeNull()
    expect(parseCamelot('')).toBeNull()
    expect(parseCamelot('not a key')).toBeNull()
  })

  test('computes required flags for each edit and permission mask', () => {
    expect(requiredFlagsForSlot(track(), 480_000)).toBe(3)
    expect(requiredFlagsForSlot(track({ inFrame: 1 }), 480_000)).toBe(7)
    expect(requiredFlagsForSlot(track({ outFrame: 479_999 }), 480_000)).toBe(7)
    expect(requiredFlagsForSlot(track({ startFrame: 1 }), 480_000)).toBe(11)
    expect(requiredFlagsForSlot(track({ gainQ16: 65_537 }), 480_000)).toBe(19)
    expect(requiredFlagsForSlot(track({ mute: true }), 480_000)).toBe(35)
    expect(requiredFlagsForSlot(track({ gainQ16: 0 }), 480_000)).toBe(51)
    expect(requiredFlagsForSlot(track({ mute: true, gainQ16: 0 }), 480_000)).toBe(51)
    expect(requiredFlagsForSlot(track(), 480_000, true)).toBe(67)
    expect(requiredFlagsForSlot(track({ inFrame: 1, startFrame: 2, gainQ16: 7, mute: true }), 480_000, true)).toBe(127)

    expect(missingPermissions(127, 127)).toEqual({ mask: 0, labels: [], manualReview: false })
    const names = ['distribution', 'private source handoff', 'trim', 'offset', 'gain', 'mute', 'recut']
    for (let bit = 0; bit < names.length; bit++) {
      expect(missingPermissions(0, 1 << bit)).toEqual({
        mask: 1 << bit,
        labels: [names[bit]!],
        manualReview: false,
      })
    }
    expect(missingPermissions(3, 127)).toEqual({
      mask: 124,
      labels: ['trim', 'offset', 'gain', 'mute', 'recut'],
      manualReview: false,
    })
    expect(missingPermissions(128 | 3, 3)).toEqual({ mask: 0, labels: [], manualReview: true })
    expect(missingPermissions(0, 0)).toEqual({ mask: 0, labels: [], manualReview: false })
  })

  test('aggregates tempo and key across valid anchors and selects the worst note', () => {
    const anchor120 = makeCustomStem({ id: 'anchor-120', slot: 0, bpm: 120, musicalKey: 'A minor' })
    const anchorInvalid = makeCustomStem({ id: 'anchor-bad', slot: 2, bpm: null, musicalKey: null })
    const candidate = makeCustomStem({ id: 'cand', slot: 1, bpm: 120, musicalKey: 'A minor' })
    const valid = scoreCandidate(candidate, { anchors: [anchor120, anchorInvalid], requiredFlags: 3 })
    expect(valid.tempoScore).toBe(100)
    expect(valid.keyScore).toBe(100)
    expect(valid.tempoNote).toBe('Exact tempo')
    expect(valid.keyNote).toBe('Same key (8A)')

    const anchor145 = makeCustomStem({ id: 'anchor-145', slot: 2, bpm: 145, musicalKey: 'Eb minor' })
    for (const anchors of [[anchor120, anchor145], [anchor145, anchor120]]) {
      const mixed = scoreCandidate(candidate, { anchors, requiredFlags: 3 })
      expect(mixed.tempoScore).toBe(67)
      expect(mixed.keyScore).toBe(70)
      expect(mixed.tempoNote).toBe('Tempo gap')
      expect(mixed.keyNote).toBe('Key clash (8A vs 2A)')
    }

    const unsetCandidate = makeCustomStem({ id: 'unset-cand', slot: 1, bpm: null, musicalKey: null })
    const unset = scoreCandidate(unsetCandidate, { anchors: [anchor120], requiredFlags: 3 })
    expect(unset.tempoScore).toBe(70)
    expect(unset.keyScore).toBe(70)
    expect(unset.tempoNote).toBe('Tempo unset')
    expect(unset.keyNote).toBe('Key unset')

    const noAnchor = scoreCandidate(candidate, { anchors: [], requiredFlags: 3 })
    expect(noAnchor.tempoScore).toBe(70)
    expect(noAnchor.keyScore).toBe(70)
    expect(noAnchor.tempoNote).toBe('Tempo unset')
    expect(noAnchor.keyNote).toBe('Key unset')

    for (const bpm of [0, -1]) {
      const invalid = makeCustomStem({ id: 'invalid-tempo', slot: 2, bpm })
      const scored = scoreCandidate(candidate, { anchors: [anchor120, invalid], requiredFlags: 3 })
      expect(scored.tempoScore).toBe(100)
      expect(scored.tempoNote).toBe('Exact tempo')
    }
  })

  test('tied tempo and key scores explain the first anchor in selection order', () => {
    const candidate = makeCustomStem({ id: 'candidate', slot: 1, bpm: 120, musicalKey: 'A minor' })
    const direct = makeCustomStem({ id: 'direct', slot: 0, bpm: 120, musicalKey: 'Eb minor' })
    const half = makeCustomStem({ id: 'half', slot: 2, bpm: 60, musicalKey: 'D major' })
    const score = (anchors: Stem[]) => scoreCandidate(candidate, { anchors, requiredFlags: 3 })
    expect(score([direct, half])).toMatchObject({ tempoNote: 'Exact tempo', keyNote: 'Key clash (8A vs 2A)' })
    expect(score([half, direct])).toMatchObject({ tempoNote: 'Half/double-time match', keyNote: 'Key clash (8A vs 10B)' })
  })

  test('writes the exact legal note for review, restriction, conflict and permitted candidates', () => {
    const anchor = makeCustomStem({ id: 'legal-anchor', slot: 0 })
    const review = makeCustomStem({ id: 'review', slot: 1, allowedFlags: 128 })
    const reviewScore = scoreCandidate(review, { anchors: [anchor], requiredFlags: 3 })
    expect(reviewScore.manualReview).toBe(true)
    expect(reviewScore.legalCompatible).toBe(false)
    expect(reviewScore.legalNote).toBe('Requires manual review')
    expect(reviewScore.missingFlags).toBe(3)
    expect(reviewScore.missingLabels).toEqual(['distribution', 'private source handoff'])

    const restricted = scoreCandidate(
      makeCustomStem({ id: 'restricted', slot: 1, allowedFlags: 0 }),
      { anchors: [anchor], requiredFlags: 3 },
    )
    expect(restricted.legalNote).toBe('Restricted: distribution, private source handoff')
    expect(restricted.legalCompatible).toBe(false)

    const external = makeCustomStem({ id: 'external', slot: 2 })
    const duplicate = makeCustomStem({ id: 'duplicate', slot: 1, payee: external.grant.payee })
    const conflict = scoreCandidate(duplicate, {
      anchors: [anchor, external],
      requiredFlags: 3,
      otherSelected: [anchor, external],
      payer: 'unrelated-payer',
    })
    expect(conflict.conflictWarning).toBe('Choose different payees and musicians for external stems.')
    expect(conflict.legalNote).toBe('Choose different payees and musicians for external stems.')
    expect(conflict.legalCompatible).toBe(false)

    const permitted = scoreCandidate(
      makeCustomStem({ id: 'permitted', slot: 1, allowedFlags: 127 }),
      { anchors: [anchor], requiredFlags: 3, otherSelected: [anchor] },
    )
    expect(permitted.legalCompatible).toBe(true)
    expect(permitted.legalNote).toBe('Permits all active edits')
    expect(permitted.reasons).toEqual([permitted.tempoNote, permitted.keyNote, permitted.legalNote])
  })

  test('checks the checkout limit when ranking the first stem in an empty selection', () => {
    const maxStroops = (1n << 64n) - 1n
    const atLimit = makeCustomStem({ id: 'at-limit', slot: 0, grant: { minPrice: String(maxStroops) } })
    const overflow = makeCustomStem({ id: 'overflow', slot: 0, grant: { minPrice: String(maxStroops + 1n) } })
    const warning = 'The combined price exceeds the checkout limit.'

    expect(rankCompanions([overflow, atLimit], [], 0)).toMatchObject([
      { stem: { id: atLimit.id }, legalCompatible: true, conflictWarning: null },
      { stem: { id: overflow.id }, legalCompatible: false, conflictWarning: warning, legalNote: warning },
    ])
  })

  test('rankCompanions applies defaults, overrides, exclusions and limits', () => {
    const current = makeCustomStem({ id: 'current', slot: 1, title: 'Current' })
    const anchor = makeCustomStem({ id: 'rank-anchor', slot: 0 })
    const open = makeCustomStem({ id: 'open', slot: 1, title: 'Open', allowedFlags: 127 })
    const limited = makeCustomStem({ id: 'limited', slot: 1, title: 'Limited', allowedFlags: 3 })
    const inactive = makeCustomStem({ id: 'inactive', slot: 1, title: 'Inactive', active: false })
    const otherSlot = makeCustomStem({ id: 'other-slot', slot: 2, title: 'Other slot' })
    const active = [current, anchor, open, limited, inactive, otherSlot]

    const defaults = rankCompanions(active, [anchor, current], 1)
    expect(defaults.map((r) => r.stem.id).sort()).toEqual(['limited', 'open'])
    expect(defaults.find((r) => r.stem.id === 'limited')!.legalCompatible).toBe(true)

    const recuts = rankCompanions(active, [anchor, current], 1, undefined, { recutsAllowed: true })
    expect(recuts.find((r) => r.stem.id === 'limited')!.missingLabels).toEqual(['recut'])
    expect(recuts.find((r) => r.stem.id === 'open')!.legalCompatible).toBe(true)

    const withMix = originalMix([
      { digest: anchor.grant.source, frames: anchor.frames },
      { digest: current.grant.source, frames: current.frames },
    ])
    withMix.tracks[1]!.gainQ16 = 70_000
    const required = rankCompanions(active, [anchor, current], 1, withMix)
    expect(required.find((r) => r.stem.id === 'limited')!.missingLabels).toEqual(['gain'])
    const overridden = rankCompanions(active, [anchor, current], 1, withMix, { requiredFlagsOverride: 3 })
    expect(overridden.find((r) => r.stem.id === 'limited')!.legalCompatible).toBe(true)

    const emptyMix = { masterFrames: anchor.frames, tracks: [] }
    expect(() => rankCompanions(active, [anchor, current], 1, emptyMix)).not.toThrow()
    expect(rankCompanions(active, [anchor, current], 1, emptyMix).find((r) => r.stem.id === 'limited')!.missingLabels).toEqual([])
    expect(rankCompanions(active, [], 1, withMix).map((r) => r.stem.id).sort()).toEqual(['current', 'limited', 'open'])

    const included = rankCompanions(active, [anchor, current], 1, undefined, { excludeSelected: false })
    expect(included.map((r) => r.stem.id).sort()).toEqual(['current', 'limited', 'open'])
    const allWithCurrent = rankCompanions(active, [anchor, current], 1, undefined, { excludeSelected: false, limit: 1 })
    expect(allWithCurrent).toHaveLength(1)
    expect(rankCompanions(active, [anchor, current], 1, undefined, { limit: 0 })).toEqual([])
    expect(rankCompanions(active, [anchor, current], 1, undefined, { limit: 1 })).toHaveLength(1)
  })

  test('rankCompanions orders by legal, overall, musical sum, price then id', () => {
    const anchor = makeCustomStem({ id: 'tie-anchor', slot: 0, bpm: 120, musicalKey: 'A minor' })
    const current = makeCustomStem({ id: 'tie-current', slot: 1, bpm: 120, musicalKey: 'A minor' })
    // A permitted tempo gap and key clash tie a restricted perfect match at 55.
    const legal = makeCustomStem({ id: 'legal', slot: 1, bpm: 170, musicalKey: 'Eb minor', allowedFlags: 127 })
    const illegal = makeCustomStem({ id: 'illegal', slot: 1, bpm: 120, musicalKey: 'A minor', allowedFlags: 1 })
    const legalFirst = rankCompanions([illegal, legal], [anchor, current], 1)
    expect(legalFirst.map((r) => r.overall)).toEqual([55, 55])
    expect(legalFirst.find((r) => r.stem.id === 'illegal')!.legalCompatible).toBe(false)
    expect(legalFirst[0]!.stem.id).toBe('legal')
    expect(legalFirst[1]!.stem.id).toBe('illegal')

    // Higher overall wins even when the lower-overall stem has the better musical sum.
    const highOverall = makeCustomStem({ id: 'high-overall', slot: 1, bpm: 120, musicalKey: 'Eb minor', grant: { minPrice: '900' } })
    const lowOverall = makeCustomStem({ id: 'low-overall', slot: 1, bpm: null, musicalKey: 'G minor', grant: { minPrice: '100' } })
    const overall = rankCompanions([lowOverall, highOverall], [anchor, current], 1)
    expect(overall.map((r) => r.stem.id)).toEqual(['high-overall', 'low-overall'])
    expect(overall[0]!.overall).toBe(85)
    expect(overall[1]!.overall).toBe(84)

    // Equal overall: the better tempo plus key sum wins even at a higher price and later id.
    const betterSum = makeCustomStem({ id: 'z-better-sum', slot: 1, bpm: 120, musicalKey: 'G minor', grant: { minPrice: '900' } })
    const worseSum = makeCustomStem({ id: 'a-worse-sum', slot: 1, bpm: 120, musicalKey: null, grant: { minPrice: '100' } })
    const musical = rankCompanions([worseSum, betterSum], [anchor, current], 1)
    expect(musical.map((r) => r.stem.id)).toEqual(['z-better-sum', 'a-worse-sum'])
    expect(musical[0]!.overall).toBe(93)
    expect(musical[1]!.overall).toBe(93)

    // Equal overall and musical sum: lower price wins even with a later id.
    const expensive = makeCustomStem({ id: 'a-expensive', slot: 1, bpm: 120, musicalKey: 'A minor', grant: { minPrice: '300' } })
    const middle = makeCustomStem({ id: 'm-middle', slot: 1, bpm: 120, musicalKey: 'A minor', grant: { minPrice: '200' } })
    const cheap = makeCustomStem({ id: 'z-cheap', slot: 1, bpm: 120, musicalKey: 'A minor', grant: { minPrice: '100' } })
    const price = rankCompanions([middle, cheap, expensive], [anchor, current], 1)
    expect(price.map((r) => r.stem.id)).toEqual(['z-cheap', 'm-middle', 'a-expensive'])

    // Equal price: lexical id order decides.
    const idA = makeCustomStem({ id: 'aaa', slot: 1, bpm: 120, musicalKey: 'A minor', grant: { minPrice: '50' } })
    const idB = makeCustomStem({ id: 'bbb', slot: 1, bpm: 120, musicalKey: 'A minor', grant: { minPrice: '50' } })
    expect(rankCompanions([idA, idB], [anchor, current], 1).map((r) => r.stem.id)).toEqual(['aaa', 'bbb'])
    expect(rankCompanions([idB, idA], [anchor, current], 1).map((r) => r.stem.id)).toEqual(['aaa', 'bbb'])
  })

  test('findConflictReplacements reports manual review, recut conflicts and respects limits', () => {
    const anchor = makeCustomStem({ id: 'conflict-anchor', slot: 0 })
    const mr = makeCustomStem({ id: 'mr', slot: 1, title: 'Manual Mr', artistName: 'Session Player', allowedFlags: 128 })
    const mrCovered = makeCustomStem({ id: 'mr-covered', slot: 1, title: 'Covered Mr', artistName: 'Session Player', allowedFlags: 131 })
    const replacement = makeCustomStem({ id: 'replacement', slot: 1, title: 'Replacement', allowedFlags: 127 })
    const replacement2 = makeCustomStem({ id: 'replacement2', slot: 1, title: 'Replacement Two', allowedFlags: 127 })
    const mix = originalMix([
      { digest: anchor.grant.source, frames: anchor.frames },
      { digest: mr.grant.source, frames: mr.frames },
    ])
    const restricted = makeCustomStem({ id: 'restricted', slot: 1, allowedFlags: 1 })
    for (const selectedStem of [mr, mrCovered]) {
      // Updated catalog terms cannot make the same recording a replacement for itself.
      const refreshed = { ...selectedStem, grant: { ...selectedStem.grant, allowedFlags: 127 } }
      const catalog = [refreshed, anchor, restricted, replacement, replacement2]
      const groups = findConflictReplacements(catalog, [anchor, selectedStem], mix)
      expect(groups).toHaveLength(1)
      expect(groups[0]!.reasons).toEqual(['Session Player · ' + selectedStem.title + ' requires manual review.'])
      expect(groups[0]!.slot).toBe(1)
      expect(groups[0]!.stem.id).toBe(selectedStem.id)
      expect(groups[0]!.replacements.map((item) => item.stem.id)).toEqual(['replacement', 'replacement2'])
    }

    const legal = makeCustomStem({ id: 'legal-conflict', slot: 1, allowedFlags: 127 })
    const noConflict = findConflictReplacements([legal, replacement], [anchor, legal], mix)
    expect(noConflict).toEqual([])

    const recutSelected = makeCustomStem({ id: 'needs-recut', slot: 1, title: 'Needs Recut', allowedFlags: 3 })
    const recutMix = originalMix([
      { digest: anchor.grant.source, frames: anchor.frames },
      { digest: recutSelected.grant.source, frames: recutSelected.frames },
    ])
    expect(findConflictReplacements([recutSelected, replacement], [anchor, recutSelected], recutMix)).toEqual([])
    const recutGroups = findConflictReplacements([recutSelected, replacement], [anchor, recutSelected], recutMix, {
      recutsAllowed: true,
    })
    expect(recutGroups).toHaveLength(1)
    expect(recutGroups[0]!.reasons).toEqual(['Session Player · Needs Recut does not allow recut.'])
    expect(recutGroups[0]!.requiredFlags).toBe(1 | 2 | 64)
    expect(
      findConflictReplacements([recutSelected, replacement, replacement2], [anchor, recutSelected], recutMix, {
        recutsAllowed: true,
        limit: 1,
      })[0]!.replacements,
    ).toHaveLength(1)

    const shortMix = { masterFrames: mix.masterFrames, tracks: [mix.tracks[1]!] }
    expect(() => findConflictReplacements([mr, replacement], [anchor, mr], shortMix)).not.toThrow()
  })
})
