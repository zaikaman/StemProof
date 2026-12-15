export type Permanent = 'failed' | 'unrelated' | 'unsupported' | 'contradiction'
export type Temporary = 'unavailable' | 'checkpoint' | 'throttled'

export class CollectionError extends Error {
  readonly reason: Permanent | Temporary
  readonly retryAfterSeconds: number | undefined
  constructor(reason: Permanent | Temporary, retryAfterSeconds?: number) {
    super(reason)
    this.reason = reason
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function temporary(reason: CollectionError['reason']): reason is Temporary {
  return reason === 'unavailable' || reason === 'checkpoint' || reason === 'throttled'
}

export function delaySeconds(attempts: number, hint = 0) {
  const schedule = Math.min(120, 5 * 2 ** attempts)
  return Math.max(schedule, Number.isFinite(hint) ? Math.min(2147483647, Math.ceil(hint)) : 0)
}
