import type { EscalationReason, ProcurementRecord, ReviewFinding } from './agentClient'

export const RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

export const REASON_LABELS: Record<EscalationReason, string> = {
  private_offer: 'Private negotiated offer',
  rights_escalation: 'Rights escalation requested',
  rights_mask_mismatch: 'Required rights mask mismatch',
  over_per_order_cap: 'Exceeds per-order spend limit',
  over_cumulative_cap: 'Exceeds remaining campaign cap',
  delegate_expired: 'Delegate grant expired',
  delegate_revoked: 'Delegate grant revoked',
  delegate_paused: 'Delegate paused by operator',
  account_inactive: 'Campaign smart account inactive',
}

export function stateTone(state: ProcurementRecord['state']): 'pass' | 'fail' | 'warn' | 'neutral' {
  if (state === 'approved') return 'pass'
  if (state === 'quarantined' || state === 'refused') return 'fail'
  if (state === 'awaiting_human' || state === 'challenged' || state === 'verifying') return 'warn'
  return 'neutral'
}

const DISPLAY_STEM_NAMES: Record<string, string> = {
  'v4sa-drums-1': 'Lantern Steps',
  'v4sa-bass-1': 'Silk Bridge',
  'v4sa-keys-1': 'Bamboo Mist',
  'catalog-drums-1': 'Lantern Steps',
  'catalog-bass-1': 'Silk Bridge',
  'catalog-keys-1': 'Bamboo Mist',
}

export function displayStemName(stemId: string | null, fallbackId: string): string {
  if (!stemId) return fallbackId.slice(0, 8)
  return DISPLAY_STEM_NAMES[stemId] ?? stemId.replace(/\s*\(v4-sa\)\s*$/i, '')
}

export function stateLabel(state: ProcurementRecord['state']): string {
  switch (state) {
    case 'approved':
      return 'Approved · Exit 0'
    case 'quarantined':
      return 'Quarantined'
    case 'awaiting_human':
      return 'Human approval'
    case 'challenged':
      return '402 Challenged'
    case 'settled':
      return 'Settled'
    case 'verifying':
      return 'Verifying'
    case 'refused':
      return 'Refused'
  }
}

export function formatRights(mask: number): string {
  if (mask === 0) return 'Any granted flags'
  const active = RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, label]) => label)
  return active.length > 0 ? active.join(', ') : `Mask ${mask}`
}

export function isUnpaidChallenge(record: Pick<ProcurementRecord, 'state' | 'txHash'>): boolean {
  return record.state === 'challenged' && !record.txHash
}

export function isChallengeExpired(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false
  const parsed = Date.parse(expiresAt)
  return Number.isFinite(parsed) && parsed <= nowMs
}

export function formatCheckoutExpiry(expiresAt: string | null | undefined, nowMs = Date.now()): string {
  if (!expiresAt) return ''
  const parsed = Date.parse(expiresAt)
  if (!Number.isFinite(parsed)) return ''
  const remainingMs = parsed - nowMs
  if (remainingMs <= 0) return 'Expired'
  const minutes = Math.ceil(remainingMs / 60_000)
  return minutes <= 1 ? 'Expires in <1 min' : `Expires in ${minutes} min`
}

export function extractFindings(record: ProcurementRecord): ReviewFinding[] {
  const report = record.verificationReport
  if (!report || typeof report !== 'object') return []
  const checks = Array.isArray(report.checks)
    ? report.checks
    : Array.isArray(report.findings)
      ? report.findings
      : []
  return checks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...(typeof item.check === 'string' ? { check: item.check } : {}),
      ...(typeof item.code === 'string' ? { code: item.code } : {}),
      ...(typeof item.status === 'string' ? { status: item.status } : {}),
      ...(typeof item.detail === 'string' ? { detail: item.detail } : {}),
      ...(typeof item.message === 'string' ? { message: item.message } : {}),
    }))
}
