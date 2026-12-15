import type { Capture } from './capture.ts'
import type { Profile } from './config.ts'
import { Store, MAX_BUNDLE, LEASE_MS } from './store.ts'
import { CollectionError, temporary } from './backoff.ts'

export type Adapters = {
  capture(profile: Profile, txHash: string, signal: AbortSignal): Promise<Capture | null>
  archive(profile: Profile, txHash: string, capture: Capture, signal: AbortSignal): Promise<string>
}

// This is a publication check only. The studio independently authenticates all
// ledger data, invocation arguments and transfers before accepting evidence.
function complete(text: string, hash: string, profile: Profile) {
  if (Buffer.byteLength(text) > MAX_BUNDLE) throw new CollectionError('unsupported')
  try {
    const data = JSON.parse(text)
    const claim = data.claims[0]
    if (data.format === 'externalize/bundle/v2' && data.network === profile.passphrase &&
        ['ledger','scp','next_scp','next_transactions','results','transactions'].every(k => typeof data[k] === 'string' && data[k]) &&
        Array.isArray(data.claims) && data.claims.length === 1 && claim.kind === 'invocation' &&
        claim.tx_hash === hash && claim.op_index === 0 && typeof claim.return_value === 'string' && claim.return_value &&
        Array.isArray(claim.events) && claim.events.length === 4 &&
        claim.events.every((event: unknown) => typeof event === 'string' && event)) return
  } catch { /* incomplete or malformed candidate */ }
  throw new CollectionError('contradiction')
}

export async function workOnce(store: Store, profile: Profile, adapters: Adapters,
  shutdown: AbortSignal, now = Date.now): Promise<boolean> {
  if (shutdown.aborted) return false
  const job = store.claim(now())
  if (!job) return false
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(LEASE_MS - 5000)])
  try {
    if (job.profile !== profile.profile) throw new CollectionError('unsupported')
    if (job.capture) {
      const bundle = await adapters.archive(profile, job.txHash, job.capture, signal)
      signal.throwIfAborted()
      complete(bundle, job.txHash, profile)
      store.publish(job, bundle, now())
    } else {
      const record = await adapters.capture(profile, job.txHash, signal)
      // Save a resolved capture even during shutdown to avoid losing metadata.
      if (record) store.captured(job, record, now())
      else if (shutdown.aborted) store.release(job)
      else store.retry(job, null, now())
    }
  } catch (failure) {
    if (shutdown.aborted) store.release(job)
    else {
      const error = failure instanceof CollectionError ? failure : new CollectionError('unavailable')
      if (temporary(error.reason)) store.retry(job, error.reason, now(), error.retryAfterSeconds)
      else store.block(job, error.reason, now())
    }
  }
  return true
}
