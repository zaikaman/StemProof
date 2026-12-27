import type { SmartAccountDelegateRecord } from '../../../../packages/stellar/src/smartAccountWallet'

export const RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function defaultExpiryInput(hoursFromNow = 72): string {
  return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString().slice(0, 16)
}

export function formatUtc(iso: string): string {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : iso
}

export function delegateBadge(d: SmartAccountDelegateRecord): { label: string; tone: 'pass' | 'fail' | 'warn' } {
  if (!d.active && !d.revokedAt) return { label: d.revocationPending ? 'Paused locally' : 'Draft', tone: 'warn' }
  if (d.revokedAt) return { label: 'Revoked', tone: 'fail' }
  if (Date.parse(d.expiresAt) <= Date.now()) return { label: 'Expired', tone: 'warn' }
  return { label: 'Active', tone: 'pass' }
}

export function rightsNames(mask: number): string {
  const active = RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, name]) => name)
  return active.length > 0 ? active.join(', ') : 'Any granted flags'
}
