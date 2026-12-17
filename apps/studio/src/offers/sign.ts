import { consentDigest } from '@stemproof/generated/stemproof.js'
import type { KeySession } from '../keys/session'
import { type Offer, type Consent, offerDigest, checkConsent } from './exchange'
import { matchSource, type Source } from './quote'
import { encode, hex } from './wire'

export async function signConsent(offer: Offer, source: Source, key: KeySession): Promise<Consent> {
  const reviewed = encode([offer, source.digest, source.frames])
  const digest = offerDigest(offer)
  const { slot, privateTerms } = offer
  const item = offer.purchase.items[slot]!
  matchSource(item, privateTerms, source)
  if (key.role !== 'musician' || key.publicKey !== item.musician)
    throw new Error('Unlock the quoted musician key.')
  if (key.payout && key.payout !== item.payee) throw Error('This offer pays a different wallet.')
  const signature = hex(await key.sign(consentDigest(digest, slot), 'approve license'))
  if (reviewed !== encode([offer, source.digest, source.frames])) throw Error('Offer changed. Review again.')
  const consent: Consent = {
    schema: 'stemproof/consent/1',
    slot,
    privateTerms: { ...privateTerms },
    orderDigest: hex(digest),
    signature,
  }
  checkConsent(offer, consent)
  return consent
}
