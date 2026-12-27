import { recover } from './recover.ts'
import type { Capture } from './capture.ts'
import type { Profile } from './config.ts'
import { type ReceiptStore, MAX_BUNDLE, LEASE_MS } from './store.ts'
import { CollectionError, temporary } from './backoff.ts'
import { logMetrics } from './logging.ts'
import { feePolicyFor } from '../../../packages/stellar/src/feePolicy.ts'

export type Adapters = {
  capture(profile: Profile, txHash: string, signal: AbortSignal): Promise<Capture | null>
  archive(profile: Profile, txHash: string, capture: Capture, signal: AbortSignal): Promise<string>
}

export async function workOnce(store: ReceiptStore, profile: Profile, adapters: Adapters,
  shutdown: AbortSignal, now = Date.now): Promise<boolean> {
  if (shutdown.aborted) return false
  const job = await store.claim(now())
  if (!job) return false
  const committed = (ok: boolean) => {
    if (!ok) logMetrics(profile.profile, { leaseConflicts: 1 })
    return ok
  }
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(LEASE_MS - 5000)])
  try {
    if (job.profile !== profile.profile) throw new CollectionError('unsupported')
    if (job.capture) {
      const bundle = await adapters.archive(profile, job.txHash, job.capture, signal)
      signal.throwIfAborted()
      if (Buffer.byteLength(bundle) > MAX_BUNDLE) throw new CollectionError('unsupported')
      if (job.capture.txHash !== job.txHash) throw new CollectionError('contradiction')
      // Recheck adapter output against the durable capture, including after restart.
      recover(bundle, job.capture, profile.passphrase, 'invocation')
      if (committed(await store.publish(job, bundle, now()))) {
        logMetrics(profile.profile, { proofBytes: Buffer.byteLength(bundle) })
      }
    } else {
      const record = await adapters.capture(profile, job.txHash, signal)
      // Save a resolved capture even during shutdown to avoid losing metadata.
      if (record) {
        if (committed(await store.captured(job, record, now()))) {
          const ceiling = feePolicyFor(profile.network).maxCombinedFeeStroops
          logMetrics(profile.profile, { feeDeviations: Number(BigInt(record.feeStroops) > ceiling) })
        }
      }
      else if (shutdown.aborted) await store.release(job)
      else committed(await store.retry(job, null, now()))
    }
  } catch (failure) {
    if (shutdown.aborted) await store.release(job)
    else {
      const error = failure instanceof CollectionError ? failure : new CollectionError('unavailable')
      if (temporary(error.reason)) committed(await store.retry(job, error.reason, now(), error.retryAfterSeconds))
      else if (committed(await store.block(job, error.reason, now())) && error.reason !== 'failed') {
        logMetrics(profile.profile, { verificationErrors: 1 })
      }
    }
  }
  return true
}
