import { randomUUID } from 'node:crypto'
import type { State } from './store.ts'
import { DEPLOYMENTS } from '../../../packages/stellar/src/deployment.ts'

export type Logger = (line: string) => void

const fields = [
  'queueDepth', 'pendingAgeMs', 'retentionMarginMs', 'headLagMs', 'policyMarginLedgers',
  'ttlMarginLedgers', 'archiveLagLedgers', 'proofBytes', 'leaseConflicts', 'verificationErrors',
  'registrationFailures', 'feeDeviations', 'accessDenials',
] as const
type Metrics = Partial<Record<typeof fields[number], number>>

export function logMetrics(epoch: string, sample: Metrics, log: Logger = console.info) {
  const profile = DEPLOYMENTS.find(p => p.epoch === epoch)
  if (!profile) return
  const values: Metrics = {}
  for (const key of fields) {
    const value = sample[key]
    if (value !== undefined && Number.isSafeInteger(value)) values[key] = value
  }
  if (!Object.keys(values).length) return
  try {
    log(JSON.stringify({ network: profile.network, epoch, ...values }))
  } catch {
    // A failed diagnostic sink cannot change a receipt's state.
  }
}

export function queueMetrics(queueDepth: number, oldest: number | null, now: number): Metrics {
  if (oldest === null) return { queueDepth }
  const pendingAgeMs = Math.max(0, now - oldest)
  return { queueDepth, pendingAgeMs, retentionMarginMs: 86_400_000 - pendingAgeMs }
}

// No free-form strings, headers, paths, errors or job payloads cross this boundary.
export function logRequest(log: Logger, started: number, status: number, state?: State) {
  log(JSON.stringify({
    requestId: randomUUID(),
    elapsedMs: Math.max(0, Math.round(performance.now() - started)),
    state: state ?? null,
    status,
    failure: status >= 500 ? 'service' : status === 429 ? 'rate_limit' :
      status === 409 ? 'not_available' : status >= 400 ? 'request' : null,
  }))
}
