import {
  assertActive,
  broadcast,
  inspect,
  type Candidate,
  type PayoutWallet,
  type Profile,
  type Purchase,
} from '@stemproof/stellar'
import { ReceiptClient, type ReceiptStatus } from '../receipts/client'

export type SubmissionStage = 'reserved' | 'registered' | 'signing' | 'send_started'

export function assertPaymentAttempt(
  saved: Readonly<{ txHash: string; quoteHash?: string; sequence?: string }>,
  attempt?: Readonly<{
    txHash: string
    sequence: string
    feeBump?: boolean
    outerTxHash?: string
    innerTxHash?: string
  }> | null,
) {
  const hashMatches =
    !attempt ||
    attempt.txHash === saved.txHash ||
    (attempt.feeBump === true &&
      attempt.outerTxHash === attempt.txHash &&
      attempt.innerTxHash === saved.txHash)
  if ((saved.quoteHash !== undefined && saved.quoteHash !== saved.txHash) ||
      (saved.sequence !== undefined && !/^[1-9]\d{0,18}$/.test(saved.sequence)) ||
      !hashMatches ||
      (attempt && saved.sequence !== undefined && saved.sequence !== attempt.sequence))
    throw Error('Payment attempt does not match the saved transaction.')
}

export interface SubmitCheckoutParams {
  profile: Profile
  purchase: Purchase
  candidate: Candidate
  wallet: PayoutWallet
  collector?: ReceiptClient
  lockIntent: () => Promise<() => Promise<void>>
  reservePending: (frozen: {
    txHash: string
    quoteHash: string
    sequence: string
    minTime: string
    expires: number
    feeStroops: string
    submissionStage: 'reserved'
  }) => Promise<void>
  markStage: (txHash: string, stage: Exclude<SubmissionStage, 'reserved'>) => Promise<void>
  cancelUnsigned: (txHash: string) => Promise<void>
  recheckPreconditions: (candidate: Candidate) => Promise<void>
  onBeforeBroadcast?: () => Promise<void> | void
}

export interface SubmitCheckoutResult {
  txHash: string
  recoveredExisting: boolean
}

function isCapturedOrAvailable(job: ReceiptStatus): boolean {
  return job.state === 'waiting_archive' || job.state === 'assembling' || job.state === 'available'
}

/**
 * Durable pre-send barrier shared by multitrack and three-slot checkouts.
 * Reserves the payer slot locally, registers the public candidate hash with the
 * collector before opening the wallet, locks the journal before signing, and
 * submits at most once after rechecking preconditions.
 */
export async function submitCheckout(params: SubmitCheckoutParams): Promise<SubmitCheckoutResult> {
  const {
    profile,
    purchase,
    candidate,
    wallet,
    collector = new ReceiptClient(location.origin),
    reservePending,
    markStage,
    cancelUnsigned,
    recheckPreconditions,
    onBeforeBroadcast,
  } = params

  assertActive(profile, purchase)
  if (candidate.profile !== profile.epoch || wallet.account !== purchase.payer)
    throw Error('Checkout deployment or payer mismatch.')
  const decoded = inspect(purchase, candidate.envelopeXdr, profile, false, candidate)
  const txHash = decoded.txHash

  const isReady = await collector.ready(profile.epoch)
  if (!isReady) {
    throw new Error('Receipt collector is unavailable. Try again before paying.')
  }

  await reservePending({
    txHash,
    quoteHash: txHash,
    sequence: decoded.sequence,
    minTime: decoded.minTime,
    expires: Number(decoded.maxTime),
    feeStroops: decoded.feeStroops,
    submissionStage: 'reserved',
  })

  // Safe rollback helper strictly for provably unsigned states.
  const safeCancel = async () => {
    try {
      await cancelUnsigned(txHash)
    } catch {
      /* Preserve the failed state error; recovery handles any leftover unsigned row. */
    }
  }

  let job: ReceiptStatus
  try {
    job = await collector.register(profile.epoch, txHash)
  } catch {
    try {
      job = await collector.status(profile.epoch, txHash)
    } catch {
      await safeCancel()
      throw new Error('Could not confirm receipt registration. Nothing was sent.')
    }
  }

  if (job.profile !== profile.epoch || job.txHash !== txHash) {
    await safeCancel()
    throw new Error('Receipt collector returned a mismatched job. Nothing was sent.')
  }
  if (job.state === 'blocked') {
    await safeCancel()
    throw new Error('Receipt registration was blocked. Nothing was sent.')
  }
  if (isCapturedOrAvailable(job)) {
    await markStage(txHash, 'send_started')
    return { txHash, recoveredExisting: true }
  }
  if (job.state !== 'pending_rpc') {
    await safeCancel()
    throw new Error('Receipt registration returned an unexpected state. Nothing was sent.')
  }

  try {
    await markStage(txHash, 'registered')
  } catch (error) {
    await safeCancel()
    throw error
  }

  let beginSend: () => Promise<void>
  try {
    beginSend = await params.lockIntent()
  } catch (error) {
    await safeCancel()
    throw error
  }
  // The server now holds the lock. Preserve the local journal on all errors.
  await markStage(txHash, 'signing')

  // From this point onward the order is locked for reconciliation even if the
  // wallet callback is lost, times out, changes accounts, or throws.
  const signedXdr = await wallet.sign(candidate.envelopeXdr, { purchase, candidate })
  if (wallet.account !== purchase.payer) {
    throw new Error('Wallet account changed after signing. Reconcile before paying again.')
  }
  const signed = inspect(purchase, signedXdr, profile, true, candidate)
  if (signed.txHash !== txHash) {
    throw new Error('Signed transaction hash does not match the reviewed candidate.')
  }

  await beginSend()
  await recheckPreconditions(candidate)
  if (Number(candidate.maxTime) <= Date.now() / 1000) {
    throw new Error('Checkout approval expired before sending. Check order status before retrying.')
  }

  await markStage(txHash, 'send_started')
  if (onBeforeBroadcast) await onBeforeBroadcast()
  try {
    await broadcast(profile, signedXdr, purchase, candidate)
  } catch {
    /* Reconcile strictly by the frozen candidate hash after this point. */
  }
  return { txHash, recoveredExisting: false }
}
