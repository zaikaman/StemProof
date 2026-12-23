import { readFileSync } from 'node:fs'
import { Buffer } from 'buffer'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  agreementDigest,
  checkRecipe,
  initSync,
  standingGrantDigest,
  termsDigest,
  validateOrder,
} from '@stemproof/generated/stemproof.js'
import { Account, build, Keypair, StrKey } from '@stemproof/stellar'
import seeds from '../../fixtures/catalog.json'
import { originalMix, replaceTrack, type Source } from '../../apps/studio/src/orders/project'
import { encodeArrangement } from '../../apps/studio/src/timeline/recipe'
import {
  buildCheckoutItems,
  effectivePriceStroops,
  isSelfOwned,
  pricingSummary,
  selectionWarnings,
} from '../../apps/studio/src/catalog/rules'
import type { Stem } from '../../apps/studio/src/catalog/api'
import { TESTNET } from '../../packages/stellar/src/deployment'
import { resolveProfile } from '../../packages/stellar/src/network'

const profile = resolveProfile(TESTNET.epoch)
const policyBytes = new Uint8Array(readFileSync('fixtures/trust/policy.json'))
const enc = (value: unknown) => new Uint8Array(Buffer.from(JSON.stringify(value)))
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

function signSelfStem(
  signer: Keypair,
  slot: number,
  sourceHex: string,
  minPrice = '25000000',
  allowedFlags = 127,
): Stem {
  const account = signer.publicKey()
  const musician = hex(StrKey.decodeEd25519PublicKey(account))
  const agreement = `Self-owned studio stem for slot ${slot}.`
  const firstSeed = seeds[0]!
  const grant = {
    networkId: TESTNET.networkId,
    checkout: TESTNET.checkout,
    nativeSac: TESTNET.nativeSac,
    slot,
    musician,
    payee: account,
    source: sourceHex,
    minPrice,
    allowedFlags,
    useCode: 1 as const,
    validFrom: firstSeed.grant.validFrom,
    validUntil: firstSeed.grant.validUntil,
    agreementDigest: hex(agreementDigest(agreement)),
  }
  const digest = hex(standingGrantDigest(enc(grant)))
  const sig = signer.signMessage(Buffer.from('StemProof: publish stem\n' + digest, 'utf8'))
  return {
    id: `self-${slot}-${sourceHex.slice(0, 8)}`,
    seeded: false,
    frames: 720_000,
    title: `Self Stem ${slot}`,
    artistName: 'Producer Self',
    agreement,
    grant,
    grantSignature: hex(sig),
  }
}

function externalCatalogStem(seedIndex: number): Stem {
  const seed = seeds[seedIndex]!
  return {
    ...seed,
    id: `seed-${seedIndex}`,
    seeded: true,
    frames: 720_000,
  }
}

function buildPrivateTerms(stems: Stem[], payer: string, flags: number[]) {
  const editor = hex(StrKey.decodeEd25519PublicKey(payer))
  const campaignId = '11'.repeat(32)
  const recipientId = '22'.repeat(32)
  return stems.map((s, i) => ({
    salt: `${i + 1}0`.repeat(32),
    campaignId,
    recipientId,
    editor,
    useCode: 1,
    validFrom: s.grant.validFrom,
    validUntil: s.grant.validUntil,
    flags: flags[i]!,
    initialRecipe: null,
    agreement: s.agreement,
  }))
}

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

describe('non-destructive replaceTrack', () => {
  test('resets only the replaced slot while preserving untouched track edits', () => {
    const sources: Source[] = [
      { digest: 'aa'.repeat(32), frames: 480_000 },
      { digest: 'bb'.repeat(32), frames: 480_000 },
      { digest: 'cc'.repeat(32), frames: 480_000 },
    ]
    const initial = originalMix(sources)
    const edited = {
      masterFrames: 600_000,
      tracks: [
        { inFrame: 12_000, outFrame: 420_000, startFrame: 24_000, gainQ16: 80_000, mute: true },
        { inFrame: 4_800, outFrame: 460_000, startFrame: 48_000, gainQ16: 49_152, mute: false },
        { inFrame: 0, outFrame: 360_000, startFrame: 10_000, gainQ16: 72_000, mute: false },
      ],
    }

    const swapped = replaceTrack(edited, 2, 720_000)

    expect(swapped).not.toBe(edited)
    expect(swapped.tracks[0]).toEqual(edited.tracks[0])
    expect(swapped.tracks[1]).toEqual(edited.tracks[1])
    expect(swapped.tracks[2]).toEqual({
      inFrame: 0,
      outFrame: 720_000,
      startFrame: 0,
      gainQ16: 65_536,
      mute: false,
    })
    expect(swapped.masterFrames).toBe(720_000)

    // Untouched shorter swap keeps existing masterFrames when >= all track ends.
    const shorterSwap = replaceTrack(edited, 0, 240_000)
    expect(shorterSwap.masterFrames).toBe(600_000)
    expect(shorterSwap.tracks[1]).toEqual(edited.tracks[1])
    expect(shorterSwap.tracks[2]).toEqual(edited.tracks[2])

    // Encoded recipe passes Rust WASM recipe validation.
    const nextSources: Source[] = [
      { digest: 'aa'.repeat(32), frames: 480_000 },
      { digest: 'bb'.repeat(32), frames: 480_000 },
      { digest: 'dd'.repeat(32), frames: 720_000 },
    ]
    const recipeBytes = encodeArrangement(swapped, 0)
    checkRecipe(
      recipeBytes,
      Uint32Array.from(nextSources, (s) => s.frames),
      new Uint32Array([127, 127, 127]),
    )
    expect(initial.tracks[0]?.gainQ16).toBe(65_536)
  })

  test('rejects invalid slot index or non-positive frames', () => {
    const base = originalMix([
      { digest: 'aa'.repeat(32), frames: 480_000 },
      { digest: 'bb'.repeat(32), frames: 480_000 },
      { digest: 'cc'.repeat(32), frames: 480_000 },
    ])
    expect(() => replaceTrack(base, -1, 480_000)).toThrow()
    expect(() => replaceTrack(base, 3, 480_000)).toThrow()
    expect(() => replaceTrack(base, 1, 0)).toThrow()
  })
})

describe('self-owned stem pricing and v2.1 checkout encoding', () => {
  test('encodes 1 self-owned stem at 0 stroops with 2 external SAC transfers and passes WASM validateOrder', () => {
    const producer = Keypair.random()
    const payer = producer.publicKey()
    const selfDrums = signSelfStem(producer, 0, '12'.repeat(32), '20000000')
    const extBass = externalCatalogStem(1)
    const extKeys = externalCatalogStem(2)
    const stems = [selfDrums, extBass, extKeys]

    expect(isSelfOwned(selfDrums, payer)).toBe(true)
    expect(isSelfOwned(extBass, payer)).toBe(false)
    expect(effectivePriceStroops(selfDrums, payer)).toBe('0')
    expect(effectivePriceStroops(extBass, payer)).toBe('30000000')

    const summary = pricingSummary(stems, payer)
    expect(summary.paidCount).toBe(2)
    expect(summary.selfCount).toBe(1)
    expect(summary.totalStroops).toBe(70_000_000n)
    expect(selectionWarnings(stems, payer)).toEqual([])

    const flags = [127, 127, 127]
    const privateTerms = buildPrivateTerms(stems, payer, flags)
    const items = buildCheckoutItems(stems, flags, privateTerms, payer)
    expect(items[0]?.price).toBe('0')
    expect(items[0]?.minPrice).toBe('20000000')
    expect(items[1]?.price).toBe('30000000')
    expect(items[2]?.price).toBe('40000000')

    const purchase = {
      networkId: TESTNET.networkId,
      checkout: TESTNET.checkout,
      nativeSac: TESTNET.nativeSac,
      orderId: 'ab'.repeat(32),
      payer,
      items,
    }
    const order = { profile: TESTNET.epoch, purchase, privateTerms }
    const digest = validateOrder(enc(order), policyBytes)
    expect(digest).toMatch(/^[a-f0-9]{64}$/)

    const tx = build(purchase, new Account(payer, '9'), profile, Number(stems[0]!.grant.validFrom))
    const op = tx.operations[0]
    expect(op?.type).toBe('invokeHostFunction')
    if (op?.type === 'invokeHostFunction') {
      expect(op.auth?.[0]?.rootInvocation.subInvocations).toHaveLength(2)
    }
  })

  test('encodes 2 self-owned stems with distinct sources and 1 external paid stem', () => {
    const producer = Keypair.random()
    const payer = producer.publicKey()
    const selfDrums = signSelfStem(producer, 0, '34'.repeat(32), '20000000')
    const selfBass = signSelfStem(producer, 1, '56'.repeat(32), '30000000')
    const extKeys = externalCatalogStem(2)
    const stems = [selfDrums, selfBass, extKeys]

    const summary = pricingSummary(stems, payer)
    expect(summary.paidCount).toBe(1)
    expect(summary.selfCount).toBe(2)
    expect(summary.totalStroops).toBe(40_000_000n)
    expect(selectionWarnings(stems, payer)).toEqual([])

    const flags = [127, 127, 127]
    const privateTerms = buildPrivateTerms(stems, payer, flags)
    const items = buildCheckoutItems(stems, flags, privateTerms, payer)
    const purchase = {
      networkId: TESTNET.networkId,
      checkout: TESTNET.checkout,
      nativeSac: TESTNET.nativeSac,
      orderId: 'cd'.repeat(32),
      payer,
      items,
    }
    const order = { profile: TESTNET.epoch, purchase, privateTerms }
    expect(validateOrder(enc(order), policyBytes)).toMatch(/^[a-f0-9]{64}$/)

    const tx = build(purchase, new Account(payer, '9'), profile, Number(stems[0]!.grant.validFrom))
    const op = tx.operations[0]
    if (op?.type === 'invokeHostFunction') {
      expect(op.auth?.[0]?.rootInvocation.subInvocations).toHaveLength(1)
    }
  })

  test('rejects 3 self-owned stems, duplicate sources across self slots, and duplicate external payees', () => {
    const producer = Keypair.random()
    const payer = producer.publicKey()
    const selfDrums = signSelfStem(producer, 0, '11'.repeat(32))
    const selfBass = signSelfStem(producer, 1, '22'.repeat(32))
    const selfKeys = signSelfStem(producer, 2, '33'.repeat(32))
    const allSelf = [selfDrums, selfBass, selfKeys]

    expect(selectionWarnings(allSelf, payer)).toContain(
      'Include at least one external paid stem. All three stems cannot belong to the paying wallet.',
    )
    const flags = [127, 127, 127]
    const terms = buildPrivateTerms(allSelf, payer, flags)
    expect(() => buildCheckoutItems(allSelf, flags, terms, payer)).toThrow(/external paid stem/i)

    // Verify WASM and Stellar builder also fail closed if items were crafted manually.
    const craftedPurchase = {
      networkId: TESTNET.networkId,
      checkout: TESTNET.checkout,
      nativeSac: TESTNET.nativeSac,
      orderId: 'ef'.repeat(32),
      payer,
      items: allSelf.map(({ grant: { networkId: _networkId, checkout: _checkout, nativeSac: _nativeSac, ...item }, grantSignature }, i) => ({
        ...item,
        grantSignature,
        grantedFlags: 127,
        price: '0',
        terms: hex(termsDigest(enc(terms[i]))),
      })),
    }
    expect(() => validateOrder(enc({ profile: TESTNET.epoch, purchase: craftedPurchase, privateTerms: terms }), policyBytes)).toThrow()
    expect(() => build(craftedPurchase, new Account(payer, '9'), profile, Number(selfDrums.grant.validFrom))).toThrow()

    // Duplicate source across 2 self-owned slots
    const duplicateSelfSource = [selfDrums, signSelfStem(producer, 1, '11'.repeat(32)), externalCatalogStem(2)]
    expect(selectionWarnings(duplicateSelfSource, payer)).toContain('Choose three different recordings.')

    // Duplicate external payee across slots
    const duplicateExt = [selfDrums, externalCatalogStem(1), { ...externalCatalogStem(2), grant: { ...externalCatalogStem(2).grant, payee: externalCatalogStem(1).grant.payee } }]
    expect(selectionWarnings(duplicateExt, payer)).toContain(
      'Choose different payees and musicians for external stems.',
    )
  })
})
