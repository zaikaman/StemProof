import type { AssetSymbol } from '../orders/money'
import type { EscalationReason, X402Challenge } from './agentClient'
import type { Listing } from '../catalog/arrangement'

const MANUAL_REVIEW_KEY = 'stemproof.manualReview'

export interface ManualReviewHandoff {
  items?: X402Challenge['items']
  procurementId?: string | undefined
  reason: EscalationReason
  message: string
  stemId?: string | undefined
  asset?: string | undefined
  assetSymbol: AssetSymbol
  amountUnits?: string | undefined
  remainingCapUnits?: string | undefined
  payee?: string | undefined
  requiredRightsMask?: number | undefined
  privateOffer?: boolean | undefined
  smartAccount?: string | undefined
  campaignId?: string | undefined
  savedAt: string
}

// The handoff is a selection hint. Only current signed catalog rows can enter the mix.
export function reviewRecordings(review: ManualReviewHandoff, rows: Listing[]) {
  const candidates = rows.filter(r => r.active !== false && (r.grant.asset ?? r.grant.nativeSac) === review.asset)
  if (review.items?.length) {
    const selected: Listing[] = []
    for (const item of review.items) {
      const matches = candidates.filter(r => r.grant.source === item.source && r.grant.payee === item.payee &&
        r.grant.minPrice === item.price)
      if (matches.length !== 1 || selected.includes(matches[0]!)) return []
      selected.push(matches[0]!)
    }
    return selected
  }
  const matches = candidates.filter(r => r.title === review.stemId && r.grant.payee === review.payee &&
    (review.privateOffer || r.grant.minPrice === review.amountUnits))
  return matches.length === 1 ? matches : []
}

export function saveManualReview(handoff: ManualReviewHandoff): void {
  try {
    sessionStorage.setItem(MANUAL_REVIEW_KEY, JSON.stringify(handoff))
  } catch {
    /* In-memory navigation still carries URL parameters. */
  }
}

export function loadManualReview(procurementId?: string | null): ManualReviewHandoff | null {
  try {
    const raw = sessionStorage.getItem(MANUAL_REVIEW_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ManualReviewHandoff>
    if (!parsed || typeof parsed !== 'object' || typeof parsed.reason !== 'string' || typeof parsed.message !== 'string') {
      return null
    }
    if ((parsed.procurementId ?? '') !== (procurementId ?? '')) return null
    if (parsed.items && (!Array.isArray(parsed.items) || !parsed.items.length ||
      parsed.items.some(item => !item || typeof item.source !== 'string'))) return null
    if (parsed.amountUnits && !/^\d+$/.test(parsed.amountUnits)) return null
    return parsed as ManualReviewHandoff
  } catch {
    return null
  }
}

export function clearManualReview(): void {
  try {
    sessionStorage.removeItem(MANUAL_REVIEW_KEY)
  } catch {
    /* Ignore storage errors. */
  }
}
