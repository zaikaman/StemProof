import { verifySettlement } from '@stemproof/generated/stemproof.js'
import type { SignedOrder } from '@stemproof/stellar'
import { MAX_PROOF } from './client'

export interface Settlement {
  ledger:number
  txHash:string
  closeTime:string
}

// Never use the collector's ledger, claimed amount or status as proof.
export function verifyReceipt(
  {profile, purchase, privateTerms}: SignedOrder, txHash:string, bundle:Uint8Array,
  policy:Uint8Array, validators:Uint8Array,
): Settlement {
  if (!bundle.length || bundle.length > MAX_PROOF) throw new Error('Invalid proof size')
  const bytes = new TextEncoder().encode(JSON.stringify({profile, purchase, privateTerms}))
  try {
    return JSON.parse(verifySettlement(bytes, txHash, bundle, policy, validators))
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      throw new Error('Receipt verification failed · ' + String(error.code))
    }
    throw new Error('Receipt verification failed')
  }
}
