import type { Report } from '../types'

// A standing grant signs an agreement digest. The text must also open that exact commitment.
export function isVerified(report: Report, slot: number): boolean {
  const checks = report.findings.filter(f => f.check === 'signatures' && f.target === 'slot:' + slot)
  return checks.every(f => f.status === 'pass') &&
    ['TERMS_MATCH', 'GRANT_VALID'].every(reason => checks.some(f => f.reason === reason))
}

export function original(slot: number, text: string, verified: boolean) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 2) throw new RangeError('Invalid agreement slot')
  return {
    name: 'agreement-' + slot + (verified ? '-verified.txt' : '-unverified.txt'),
    bytes: new TextEncoder().encode(text),
    verified,
  }
}

export async function agreementHash(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}
