import { CollectionError } from './backoff.ts'
import { upstreamJson, type Capture } from './capture.ts'
import { assertCollector, type Profile } from './config.ts'
import { exnode } from './exnode.ts'
import { recover } from './recover.ts'
import { logMetrics } from './logging.ts'

/** Checkpoints end at 63 mod 64. Ledger N's evidence always needs N+1. */
export function successorCheckpoint(ledger: number) {
  return Math.floor((ledger + 1) / 64) * 64 + 63
}

export async function archive(profile: Profile, txHash: string, saved: Capture, signal: AbortSignal,
  request: typeof fetch = fetch, run: typeof exnode = exnode): Promise<string> {
  if (saved.txHash !== txHash) throw new CollectionError('contradiction')
  assertCollector(profile)
  const tip = await upstreamJson(request, profile.archive + '/.well-known/stellar-history.json', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  }, 1 << 20)
  if (!Number.isSafeInteger(tip?.currentLedger) || tip.currentLedger < 1) throw new CollectionError('unavailable')
  const lag = Math.max(0, successorCheckpoint(saved.ledger) - tip.currentLedger)
  logMetrics(profile.profile, { archiveLagLedgers: lag })
  if (lag) throw new CollectionError('checkpoint')
  const invocation = await run(profile, txHash, signal)
  if (invocation !== null) return recover(invocation, saved, profile.passphrase, 'invocation')
  const transactions = await run(profile, txHash, signal, saved.ledger)
  if (transactions === null) throw new CollectionError('unavailable')
  return recover(transactions, saved, profile.passphrase)
}
