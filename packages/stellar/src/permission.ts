import { StrKey } from '@stellar/stellar-sdk'
import {
  confidentialGrant,
  agreementDigest,
  licenseTermsDigest,
  privateGrantDigest,
  licenseOrderDigest,
} from '../../../generated/stemproof.js'
import type { StandingGrantInput, Purchase } from './types.ts'

import { commitments } from '../../../circuits/private-terms/terms.ts'
import { dealFor } from './compliance.ts'
import { complianceProfile, confidentialProfile } from './deployment.ts'

export type Proposal = {
  hybrid?: import('./types.ts').InlineGrantProof & { keyId: string }
  confidentialMode?: boolean | undefined
  transferId?: string | undefined
  floor?: string | undefined
  useTime?: string | undefined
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
  pqKeyId?: string | null
  pqSig?: string | null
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
  signingKeyId?: string,
) {
  if (base.payeeMuxId != null)
    throw Error('Private offers require a direct musician G-address payout under the active v4 contract.')
  if (offer.confidentialMode && base.asset && base.asset !== base.nativeSac)
    throw Error('Encrypted ERC-7984 settlement is only available for XLM listings.')
  const hybrid = offer.hybrid
  const keyId = hybrid?.keyId ?? signingKeyId
  if (keyId && !base.asset && !offer.confidentialMode)
    throw Error('This settlement does not accept hybrid grants.')
  if (signature && base.pqKeyId && !hybrid) throw Error('Missing private hybrid signature.')
  const asset = base.asset && !offer.confidentialMode ? { asset: base.asset } : {}
  const key = keyId ? { pqKeyId: keyId } : {}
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
    !/^[1-9]\d{0,18}$/.test(price) ||
    BigInt(price) > 9223372036854775807n ||
    !Number.isSafeInteger(flags) ||
    flags < 3 ||
    !/^[1-9]\d{0,11}$/.test(validFrom) ||
    !/^[1-9]\d{0,11}$/.test(validUntil) ||
    +validUntil <= +validFrom ||
    +validUntil > 253402300799 ||
    !!offer.confidentialMode !== (offer.transferId !== undefined) ||
    !label.trim() ||
    label.length > 240 ||
    /[\p{Cc}\p{Cf}]/u.test(label) ||
    !offer.agreement.trim() ||
    /\p{Cf}/u.test(agreement) ||
    new TextEncoder().encode(agreement).length > 16384 ||
    /[^\t\n\r\x20-\x7e\u00a0-\u{10ffff}]/u.test(agreement) ||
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
    ...asset, ...key,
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
    ...asset,
    ...(hybrid && { inlinePqKeys: [hybrid.publicKey] }),
    networkId,
    checkout,
    nativeSac,
    payer: buyer,
    orderId: salt,
    items: [
      {
        ...key,
        ...(hybrid && { inlinePqIndex: 0, pqSig: hybrid.pqSig, walletPqBindingSig: hybrid.walletPqBindingSig }),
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
  if (offer.confidentialMode) {
    if (
      !offer.transferId ||
      !/^[0-9a-f]{64}$/.test(offer.transferId) ||
      networkId !== confidentialProfile.networkId
    )
      throw Error('A prepared Testnet transfer is required.')
    // The private terms digest includes the campaign salt. Do not expose a
    // deterministic hash of the price or agreement to the public ledger.
    const item = purchase.items[0]!
    const deal = offer.floor !== undefined ? dealFor(request,item.terms,offer) : undefined
    const encrypted: Purchase = {
      ...purchase,
      checkout: deal ? complianceProfile.checkout : confidentialProfile.checkout,
      asset: confidentialProfile.assetContract,
      orderId: offer.transferId,
      items: [{ ...item, price: '0', minPrice: '0', terms: offer.transferId, agreementDigest: deal ? commitments(deal).terms : item.terms }],
    }
    return {
      grant,
      terms,
      purchase: encrypted,
      deal,
      digest: hex(confidentialGrant(encode(encrypted), signature !== undefined)),
    }
  }
  if (offer.transferId !== undefined) throw Error('Unexpected confidential transfer.')
  const bytes = encode(purchase)
  if (signature !== undefined) licenseOrderDigest(bytes)
  return { grant, terms, purchase, digest: hex(privateGrantDigest(bytes)) }
}
