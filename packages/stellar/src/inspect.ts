import { Keypair, Transaction, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { checkoutOperation } from './build.ts'
import { CheckoutError } from './errors.ts'
import { assertFeeBounds, feePolicyFor } from './feePolicy.ts'
import { readArchivedEntries, type Profile } from './network.ts'
import type { Purchase } from './types.ts'

export interface Decoded {
  txHash:string
  envelopeXdr:string
  feeStroops:string
  sequence:string
  minTime:string
  maxTime:string
  archivedSorobanEntries:number[]
}

export interface Candidate extends Decoded {
  availableStroops?:string
  fresh:boolean[]
  digest:string
  profile:string
}

/** Verify structural bounds here, even for historical imports. Senders separately check wall time. */
export function inspect(p:Purchase, envelopeXdr:string, profile:Profile, signed=true, reviewed?:Candidate):Decoded {
  const mismatch = new CheckoutError('ChangedTransaction')
  if (envelopeXdr.length > 4*1024*1024) throw mismatch
  const envelope = xdr.TransactionEnvelope.fromXDR(envelopeXdr,'base64')
  if (envelope.type !== 'envelopeTypeTx' || envelope.toXDR('base64') !== envelopeXdr) throw mismatch
  const {tx,signatures} = envelope.value
  const operation = checkoutOperation(p,profile)
  const transaction = new Transaction(envelope,profile.networkPassphrase)
  if (transaction.source !== p.payer || tx.seqNum<=0n || tx.memo.type !== 'memoNone' ||
      tx.cond.type !== 'precondTime' || tx.ext.type !== 'sorobanData' ||
      tx.operations.length !== 1 || tx.operations[0]?.toXDR('base64') !== operation.toXDR('base64') ||
      signatures.length !== Number(signed)) throw mismatch
  assertFeeBounds(feePolicyFor(profile.network), BigInt(tx.fee), tx.ext.value.resourceFee, mismatch)
  let archivedSorobanEntries: number[]
  try {
    archivedSorobanEntries = readArchivedEntries(tx.ext.value, profile.protocol).indices
  } catch {
    throw mismatch
  }
  const {minTime,maxTime} = tx.cond.value
  if (minTime>=maxTime || p.items.some(i=>maxTime>BigInt(i.validUntil) || minTime<BigInt(i.validFrom))) throw mismatch
  const hash = transaction.hash()
  const payer = Keypair.fromPublicKey(p.payer)
  if (signed && (!payer.verify(hash, signatures[0]!.signature) ||
      !Buffer.from(payer.signatureHint()).equals(Buffer.from(signatures[0]!.hint.value))))
    throw new CheckoutError('Unauthorized')
  const decoded = {txHash:Buffer.from(hash).toString('hex'),envelopeXdr,
    sequence:tx.seqNum.toString(),minTime:minTime.toString(),maxTime:maxTime.toString(),feeStroops:String(tx.fee),
    archivedSorobanEntries}
  if (reviewed) {
    const original = xdr.TransactionEnvelope.fromXDR(reviewed.envelopeXdr,'base64')
    if (original.type !== 'envelopeTypeTx' || original.value.tx.toXDR('base64') !== tx.toXDR('base64') ||
        reviewed.profile !== profile.epoch || reviewed.txHash !== decoded.txHash ||
        reviewed.sequence !== decoded.sequence || reviewed.feeStroops !== decoded.feeStroops ||
        reviewed.minTime !== decoded.minTime || reviewed.maxTime !== decoded.maxTime ||
        !Array.isArray(reviewed.archivedSorobanEntries) ||
        reviewed.archivedSorobanEntries.length !== archivedSorobanEntries.length ||
        reviewed.archivedSorobanEntries.some((value, index) => value !== archivedSorobanEntries[index])) throw mismatch
  }
  return decoded
}
