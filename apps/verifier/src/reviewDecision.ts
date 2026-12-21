import type { Review } from './types'

export { reminder } from '@stemproof/ui'
export type DeliveryDecision = 'Allowed' | 'Blocked' | 'Needs review'
const restrictions = new Set(['CAMPAIGN_MISMATCH', 'RECIPIENT_MISMATCH', 'OUT_OF_SCOPE', 'PERMISSION_DENIED'])
export function decision({ report, manifest }: Review): DeliveryDecision {
  if (report.findings.some(f => f.check === 'edition' && f.status === 'fail')) return 'Blocked'
  if (!manifest || manifest.privateTerms.length !== 3) return 'Needs review'
  const issues = report.findings.filter((f) => f.status !== 'pass')
  if (report.overall === 'pass' && !issues.length) return 'Allowed'
  if (
    report.overall === 'fail' &&
    issues.length &&
    issues.every((f) => f.check === 'scope' && f.status === 'fail' && restrictions.has(f.reason))
  )
    return 'Blocked'
  return 'Needs review'
}
