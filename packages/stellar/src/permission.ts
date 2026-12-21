import { StrKey } from '@stellar/stellar-sdk'
import {
  agreementDigest,
  licenseTermsDigest,
  privateGrantDigest,
  licenseOrderDigest,
} from '../../../generated/stemproof.js'
import type { StandingGrantInput, Purchase } from './types.ts'

export type Proposal = {
  price: string
  flags: number
  validFrom: string
  validUntil: string
  agreement: string
}
export type PermissionRequest = {
  stemId: string
  campaignId: string
  recipientId: string
  label: string
  salt: string
  commitment: string
  proposal: Proposal
}
export type Permission = PermissionRequest & {
  id: string
  buyer: string
  status: 'pending' | 'accepted' | 'declined' | 'countered' | 'expired'
  response: Proposal | null
  signature: string | null
}
const hex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('')
const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data))

// Use a one-item order for canonical validation. Slot and order ID are deliberately
// absent from the permission digest so a buyer can combine independent offers.
export function privateLicense(
  base: Omit<StandingGrantInput, 'slot'>,
  request: PermissionRequest,
  buyer: string,
  offer: Proposal,
  signature?: string,
) {
  const { networkId, checkout, nativeSac, musician, source, payee } = base
  const { price, flags, validFrom, validUntil } = offer
  const { campaignId, recipientId, label, salt, commitment } = request
  const agreement =
    offer.agreement +
    '\nCampaign: ' +
    label +
    '\nBuyer: ' +
    buyer +
    '\nCampaign ID: ' +
    campaignId +
    '\nRecipient ID: ' +
    recipientId
  if (
    !offer.agreement.trim() ||
    /\p{Cf}/u.test(agreement) ||
    new TextEncoder().encode(agreement).length > 16384 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(agreement) ||
    (flags & 131) !== 3 ||
    flags > 1023
  )
    throw Error('Check the agreement and permissions.')
  const terms = {
    salt,
    campaignId,
    recipientId,
    editor: hex(StrKey.decodeEd25519PublicKey(buyer)),
    useCode: 1,
    validFrom,
    validUntil,
    flags,
    initialRecipe: flags & 64 ? null : commitment,
    agreement,
  }
  const grant = {
    networkId,
    checkout,
    nativeSac,
    musician,
    source,
    payee,
    minPrice: price,
    allowedFlags: flags | 1024,
    useCode: 1,
    validFrom,
    validUntil,
    agreementDigest: hex(agreementDigest(agreement)),
  }
  const purchase: Purchase = {
    networkId,
    checkout,
    nativeSac,
    payer: buyer,
    orderId: salt,
    items: [
      {
        musician,
        source,
        payee,
        minPrice: price,
        price,
        allowedFlags: grant.allowedFlags,
        grantedFlags: flags,
        validFrom,
        validUntil,
        useCode: 1,
        agreementDigest: grant.agreementDigest,
        slot: 0,
        terms: hex(licenseTermsDigest(encode(terms))),
        grantSignature: signature ?? '00'.repeat(64),
      },
    ],
  }
  const bytes = encode(purchase)
  if (signature !== undefined) licenseOrderDigest(bytes)
  return { grant, terms, digest: hex(privateGrantDigest(bytes)) }
}
