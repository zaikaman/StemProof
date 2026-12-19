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
  overrides: Partial<Stem> & { slot: number; id: string; allowedFlags?: number; payee?: string },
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
    expect(lockedScore.overall).toBe(Math.round(0.3 * 100 + 0.25 * 92 + 0.45 * 0))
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
