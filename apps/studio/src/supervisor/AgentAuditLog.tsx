import { Spinner, StatusBadge } from '@stemproof/ui'
import { formatAssetAmount } from '../orders/money'
import { HumanApprovalRequiredError, type ProcurementRecord } from './agentClient'
import {
  displayStemName,
  formatCheckoutExpiry,
  isChallengeExpired,
  isUnpaidChallenge,
  REASON_LABELS,
  stateLabel,
  stateTone,
} from './agentControlsFormat'

export function AgentAuditLog({
  procurements,
  assetSymbol,
  checkingReceiptId,
  cancelingId,
  remainingCap,
  onCheckNow,
  onCancelCheckout,
  onReviewEscalation,
  onInspectFindings,
}: {
  procurements: ProcurementRecord[]
  assetSymbol: 'XLM' | 'USDC'
  checkingReceiptId: string | null
  cancelingId?: string | null | undefined
  remainingCap: string | undefined
  onCheckNow: (rec: ProcurementRecord) => void
  onCancelCheckout?: ((rec: ProcurementRecord) => void) | undefined
  onReviewEscalation: (err: HumanApprovalRequiredError) => void
  onInspectFindings: (rec: ProcurementRecord) => void
}) {
  if (procurements.length === 0) return null
  return (
    <details className="sv-details" open>
      <summary>
        <span className="sv-summary-title">
          <span>Procurement audit log</span>
          <span className="sv-summary-meta">
            {procurements.length} {procurements.length === 1 ? 'record' : 'records'}
          </span>
        </span>
      </summary>
      <div className="sv-details-body">
        <div className="sv-audit-list">
          {procurements.map((rec) => {
            const unpaid = isUnpaidChallenge(rec)
            const expired = unpaid && isChallengeExpired(rec.expiresAt)
            return (
              <div className="sv-audit-row-wrap" key={rec.procurementId}>
                <div className="sv-audit-row">
                  <div className="sv-audit-meta">
                    <StatusBadge tone={expired ? 'neutral' : stateTone(rec.state)}>
                      {rec.state === 'verifying' ? (
                        <span className="sv-verifying-badge">
                          <Spinner size={11} />
                          <span>Verifying receipt</span>
                        </span>
                      ) : expired ? (
                        'Expired'
                      ) : (
                        stateLabel(rec.state)
                      )}
                    </StatusBadge>
                    <strong className="sv-audit-stem">{displayStemName(rec.stemId, rec.procurementId)}</strong>
                    {rec.amountUnits && (
                      <span className="sv-payload-meta">
                        {formatAssetAmount(rec.amountUnits, assetSymbol)} {assetSymbol}
                      </span>
                    )}
                    {rec.txHash && (
                      <span className="sv-payload-meta">tx {rec.txHash.slice(0, 8)}…</span>
                    )}
                    {unpaid && !expired && rec.expiresAt && (
                      <span className="sv-payload-meta">{formatCheckoutExpiry(rec.expiresAt)}</span>
                    )}
                    {rec.escalationReason && (
                      <span className="sv-payload-meta">{REASON_LABELS[rec.escalationReason]}</span>
                    )}
                  </div>
                  <div className="sv-row">
                    {unpaid && !expired && onCancelCheckout && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        disabled={cancelingId === rec.procurementId}
                        onClick={() => onCancelCheckout(rec)}
                      >
                        {cancelingId === rec.procurementId ? 'Canceling…' : 'Cancel checkout'}
                      </button>
                    )}
                    {rec.state === 'verifying' && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        disabled={checkingReceiptId === rec.procurementId}
                        onClick={() => onCheckNow(rec)}
                      >
                        {checkingReceiptId === rec.procurementId ? 'Checking…' : 'Check now'}
                      </button>
                    )}
                    {(rec.state === 'approved' || rec.state === 'verifying') && (
                      <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">View Library</a>
                    )}
                    {rec.state === 'awaiting_human' && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() =>
                          onReviewEscalation(
                            new HumanApprovalRequiredError({
                              reason: rec.escalationReason ?? 'private_offer',
                              message: rec.resolutionNote ?? 'Human approval is required before any spend.',
                              procurementId: rec.procurementId,
                              items: rec.reviewItems ?? rec.challenge?.items,
                              smartAccount: rec.smartAccount,
                              stemId: displayStemName(rec.stemId, rec.procurementId),
                              asset: rec.asset ?? undefined,
                              amountUnits: rec.amountUnits ?? undefined,
                              payee: rec.payee ?? undefined,
                              requiredRightsMask: rec.requiredRightsMask,
                              privateOffer: rec.privateOffer,
                              remainingCapUnits: remainingCap,
                              zeroSpend: true,
                            }),
                          )
                        }
                      >
                        Review escalation
                      </button>
                    )}
                    {(rec.state === 'quarantined' || rec.verificationReport) && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => onInspectFindings(rec)}
                      >
                        Inspect findings
                      </button>
                    )}
                  </div>
                </div>
                {rec.state === 'verifying' && (
                  <div className="sv-verifying-note" role="status">
                    <Spinner size={12} />
                    <span>
                      Payment confirmed. Finalizing your receipt (usually 1–5 min) —{' '}
                      {checkingReceiptId === rec.procurementId ? 'checking now…' : 'updates automatically.'}
                    </span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </details>
  )
}
