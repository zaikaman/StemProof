import { StrKey, xdr, scValToNative } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { confidentialGrant, confidentialOpening } from '../../../generated/stemproof.js'
import { commitments, hex32, type Deal } from '../../../circuits/private-terms/terms.ts'
import type { Input } from '../../../circuits/private-terms/prove.ts'
import type { Purchase } from './types.ts'
import { complianceProfile, HISTORICAL_COMPLIANCE } from './deployment.ts'

import { poseidon2, poseidon3 } from 'poseidon-lite'

import type { PermissionRequest } from './permission.ts'

// Two big-endian 128-bit limbs preserve every byte before field compression.
function scalar(hex: string) {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw Error('Invalid private campaign reference.')
  return poseidon2([BigInt('0x' + hex.slice(0, 32)), BigInt('0x' + hex.slice(32))]).toString()
}

type Brief = Pick<PermissionRequest, 'campaignId' | 'recipientId' | 'salt'>
function briefInputs(request: Brief) {
  return {
    campaign: scalar(request.campaignId),
    recipient: scalar(request.recipientId),
    salt: scalar(request.salt),
  }
}

export function briefFor(request: Brief) {
  const { campaign, recipient, salt } = briefInputs(request)
  return hex32(poseidon3([campaign, recipient, salt]))
}
export function dealFor(
  request: Brief,
  agreement: string,
  offer: {
    price: string
    flags: number
    validFrom: string
    validUntil: string
    floor?: string | undefined
    useTime?: string | undefined
  },
): Deal {
  const { floor, price, useTime, validFrom: start, validUntil: end, flags: granted } = offer
  if (!floor || !/^[1-9]\d{0,18}$/.test(floor) || BigInt(floor) > BigInt(price))
    throw Error('The fee must meet the musician’s minimum price.')
  if (!useTime || !/^[1-9]\d{0,11}$/.test(useTime) || +useTime < +start || +useTime >= +end)
    throw Error('Choose a campaign use time within the signed period.')
  return {
    ...briefInputs(request),
    agreement: scalar(agreement),
    price,
    floor,
    granted,
    allowed: granted,
    start,
    end,
    useTime,
  }
}

export function proofInput(p: Purchase, deal: Deal, transfer: Uint8Array, key: Uint8Array): Input {
  const c = commitments(deal)
  if (
    (p.checkout !== complianceProfile.checkout && p.checkout !== HISTORICAL_COMPLIANCE.checkout) ||
    c.terms !== p.items[0]?.agreementDigest ||
    confidentialOpening(transfer, key)?.toString() !== deal.price
  )
    throw Error('The opening or terms do not match this signed permission.')
  const grant = confidentialGrant(new TextEncoder().encode(JSON.stringify(p)), true)
  const point = Buffer.from(scValToNative(xdr.ScVal.fromXDR(Buffer.from(transfer))).payload.c_transfer)
  const dec = (bytes: Uint8Array) => BigInt('0x' + Buffer.from(bytes).toString('hex')).toString()
  return {
    ...deal,
    ...c,
    order: p.orderId,
    network: p.networkId,
    contract: Buffer.from(StrKey.decodeContract(p.checkout)).toString('hex'),
    grant: Buffer.from(grant).toString('hex'),
    cx: dec(point.subarray(0, 32)),
    cy: dec(point.subarray(32)),
    blind: dec(key.subarray(44)),
  }
}
