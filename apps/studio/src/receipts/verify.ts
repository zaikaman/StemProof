import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { validatePolicy } from '@stemproof/generated/stemproof.js'
import type { Policy, Profile, TrustSnapshot } from '@stemproof/stellar'
import { TESTNET_TRUST } from '../../../../packages/stellar/src/identity'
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

// Site purchases are bound to their saved trust bytes. Standalone file verification
// deliberately uses the independent policy supplied by the verifier.
export function trustSnapshot(profile: Profile, setup: {
  policy: Uint8Array
  validators: Uint8Array
  snapshot?: TrustSnapshot
}): TrustSnapshot {
  validatePolicy(setup.policy, setup.validators)
  const policy: Policy = JSON.parse(new TextDecoder().decode(setup.policy))
  const { epoch, policyId, firstLedger, lastLedger, validatorFileSha256 } = policy
  if (epoch !== profile.epoch || firstLedger !== profile.firstLedger ||
      policy.protocol !== profile.protocol || policy.networkPassphrase !== profile.networkPassphrase ||
      policy.checkout !== profile.checkout || policy.nativeSac !== profile.nativeSac ||
      policy.deploymentWasmHash !== profile.deploymentWasmHash ||
      validatorFileSha256 !== TESTNET_TRUST.validatorFileSha256 || lastLedger === 0xffffffff)
    throw Error('Trust policy does not match the deployment.')
  const snapshot = Object.freeze({
    epoch, policyId, firstLedger, lastLedger, validatorFileSha256, policySha256: bytesToHex(sha256(setup.policy)),
  })
  const saved = setup.snapshot
  if (saved && (Object.keys(snapshot) as (keyof TrustSnapshot)[]).some(key => saved[key] !== snapshot[key]))
    throw Error('Saved trust snapshot mismatch.')
  return snapshot
}
