import type { AssetSymbol } from '../orders/money'
import type { EscalationReason } from './agentClient'

const MANUAL_REVIEW_KEY = 'stemproof.manualReview'

export interface ManualReviewHandoff {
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
    if (procurementId && parsed.procurementId && parsed.procurementId !== procurementId) {
      return null
    }
    if (procurementId && !parsed.procurementId) {
      return null
    }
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
