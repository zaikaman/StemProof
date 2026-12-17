import { consentDigest, orderDigest, verifyMusician } from '@stemproof/generated/stemproof.js'
import type { Context, Purchase, Terms } from '@stemproof/stellar'
import { unsigned } from './freeze'
import { commitment, type PublicItem } from './quote'
import type { Round } from './revise'
import { bytes, contextKeys, contextOf, fields, hex, now, read, slotIndex, unhex } from './wire'

export type Offer = {
  schema: 'stemproof/offer/1'
  purchase: Context & { items: PublicItem[] }
  slot: number
  privateTerms: Terms
}
export type Consent = {
  schema: 'stemproof/consent/1'
  slot: number
  orderDigest: string
  privateTerms: Terms
  signature: string
}

export function makeOffer(round: Round, slot: number): Offer {
  const items = round.purchase.items.map(({ signature, ...item }) => item)
  return {
    schema: 'stemproof/offer/1',
    purchase: { ...contextOf(round.purchase), items },
    slot,
    privateTerms: round.quotes[slotIndex(slot)]!.privateTerms,
  }
}

export function offerDigest(offer: Offer, time = now()) {
  fields(offer, ['schema', 'purchase', 'slot', 'privateTerms'])
  if (offer.schema !== 'stemproof/offer/1') throw new Error('Expected a private v1 offer.')
  const { purchase, slot, privateTerms } = offer
  fields(purchase, [...contextKeys, 'items'])
  const items = purchase.items.map((item) => {
    fields(item, ['slot', 'musician', 'source', 'terms', 'payee', 'price', 'acceptBefore'])
    return { ...item, signature: unsigned }
  })
  const digest = orderDigest(bytes({ ...contextOf(purchase), items }))
  if (commitment(privateTerms) !== items[slotIndex(slot)]!.terms) throw new Error('Agreement commitment changed.')
  if (items.some((item) => BigInt(item.acceptBefore) <= BigInt(time))) throw new Error('Offer expired.')
  return digest
}
export function parseOffer(raw: string, time = now()): Offer {
  const offer = read(raw) as Offer
  offerDigest(offer, time)
  return offer
}

export function checkConsent(offer: Offer, consent: Consent, time = now()) {
  fields(consent, ['schema', 'slot', 'orderDigest', 'privateTerms', 'signature'])
  const digest = offerDigest(offer, time)
  if (
    consent.schema !== 'stemproof/consent/1' ||
    consent.slot !== offer.slot ||
    consent.orderDigest !== hex(digest)
  )
    throw new Error('Stale consent. Request approval of the current order.')
  const item = offer.purchase.items[offer.slot]!
  if (commitment(consent.privateTerms) !== item.terms) throw new Error('Changed terms in consent.')
  if (!verifyMusician(unhex(item.musician), item.payee, consentDigest(digest, offer.slot), unhex(consent.signature, 64), false))
    throw new Error('Invalid consent signature. Return the final approval for this order.')
}
export function acceptConsent(round: Round, raw: string, time = now()): Round {
  const consent = read(raw) as Consent
  const slot = slotIndex(consent.slot)
  checkConsent(makeOffer(round, slot), consent, time)
  if (consent.orderDigest !== round.digest) throw new Error('Order digest mismatch.')
  const existing = round.consents[slot]
  if (existing) {
    if (existing.signature === consent.signature) return round
    throw new Error('A different signature was already accepted.')
  }
  const consents = [...round.consents]
  consents[slot] = consent
  return { ...round, consents }
}
export function signedPurchase(round: Round, time = now()): Purchase {
  const items = round.purchase.items.map((item, slot) => {
    const consent = round.consents[slot]
    if (!consent || consent.orderDigest !== round.digest) throw new Error('All three consents are required.')
    checkConsent(makeOffer(round, slot), consent, time)
    return { ...item, signature: consent.signature }
  })
  return { ...contextOf(round.purchase), items }
}
