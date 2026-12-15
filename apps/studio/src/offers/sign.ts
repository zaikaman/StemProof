import { consentDigest } from '@stemproof/generated/stemproof.js'
import type { KeySession } from '../keys/session'
import { type Offer, type Consent, offerDigest, checkConsent } from './exchange'
import { matchSource, type Source } from './quote'
import { hex } from './wire'

export async function signConsent(offer: Offer, source: Source, key: KeySession): Promise<Consent> {
  const digest = offerDigest(offer)
  const { slot, privateTerms } = offer
  const item = offer.purchase.items[slot]!
  matchSource(item, privateTerms, source)
  if (key.role !== 'musician' || key.publicKey !== item.musician)
    throw new Error('Unlock the quoted musician key.')
  const signature = hex(await key.sign(consentDigest(digest, slot)))
  const consent: Consent = {
    schema: 'stemproof/consent/1',
    slot,
    privateTerms,
    orderDigest: hex(digest),
    signature,
  }
  checkConsent(offer, consent)
  return consent
}
