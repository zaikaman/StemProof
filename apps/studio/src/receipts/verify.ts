import { verifyPublicSettlement, verifySettlement } from '@stemproof/generated/stemproof.js'
import type { SignedOrder } from '@stemproof/stellar'
import { MAX_PROOF } from './client'

export interface Settlement {
  ledger:number
  txHash:string
  closeTime:string
}

export function verifyOrderReceipt(
  order: Pick<SignedOrder, 'profile' | 'purchase'>,
  txHash: string,
  expectedDigest: string,
  bundle: Uint8Array,
  policy: Uint8Array,
  validators: Uint8Array,
  multitrack: boolean,
  expectedLedger?: number | null,
): Settlement {
  if (!bundle.length || bundle.length > MAX_PROOF) throw new Error('Invalid proof size')
  const bytes = new TextEncoder().encode(JSON.stringify(order.purchase))
  try {
    const result: Settlement & { orderDigest?: string } = JSON.parse(
      verifyPublicSettlement(bytes, order.profile, txHash, bundle, policy, validators, multitrack),
    )
    if (
      result.txHash !== txHash ||
      result.orderDigest !== expectedDigest ||
      !Number.isSafeInteger(result.ledger) ||
      result.ledger <= 0 ||
      (expectedLedger !== undefined && expectedLedger !== null && result.ledger !== expectedLedger)
    )
      throw Error('Receipt mismatch')
    return { ledger: result.ledger, txHash: result.txHash, closeTime: result.closeTime }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      throw new Error('Receipt verification failed · ' + String(error.code))
    }
    throw new Error('Receipt verification failed')
  }
}

// Never use the collector's ledger, claimed amount or status as proof.
export function verifyReceipt(
  {profile, purchase, privateTerms}: SignedOrder, txHash:string, bundle:Uint8Array,
  policy:Uint8Array, validators:Uint8Array, expectedLedger?:number|null,
): Settlement {
  if (!bundle.length || bundle.length > MAX_PROOF) throw new Error('Invalid proof size')
  const bytes = new TextEncoder().encode(JSON.stringify({profile, purchase, privateTerms}))
  try {
    const result: Settlement = JSON.parse(verifySettlement(bytes, txHash, bundle, policy, validators))
    if (result.txHash !== txHash || !Number.isSafeInteger(result.ledger) || result.ledger <= 0 ||
        (expectedLedger !== undefined && result.ledger !== expectedLedger)) throw Error('Receipt mismatch')
    return result
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      throw new Error('Receipt verification failed · ' + String(error.code))
    }
    throw new Error('Receipt verification failed')
  }
}
