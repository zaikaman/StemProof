import { Dialog, StatusBadge } from '@stemproof/ui'
import { formatAssetAmount } from '../orders/money'
import { db } from '../orders/db'
import type {
  HumanApprovalRequiredError,
  ProcurementRecord,
  ReviewFinding,
} from './agentClient'
import { formatRights, REASON_LABELS } from './agentControlsFormat'
import { saveManualReview, type ManualReviewHandoff } from './manualReview'

export function AgentQuarantineDialog({
  record,
  findings,
  decisionNote,
  decisionBusy,
  onDecisionNoteChange,
  onDecision,
  onClose,
}: {
  record: ProcurementRecord | null
  findings: ReviewFinding[]
  decisionNote: string
  decisionBusy: boolean
  onDecisionNoteChange: (note: string) => void
  onDecision: (record: ProcurementRecord, decision: 'hold' | 'request_replacement') => void
  onClose: () => void
}) {
  const approved = record?.state === 'approved'
  return (
    <Dialog.Root
      open={Boolean(record)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector action-dialog">
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>{approved ? 'Approved recording' : 'Quarantine detail'} · stemproof/review/2</Dialog.Title>
              <Dialog.Description>
                {approved
                  ? `${record.stemId} passed offline verification.`
                  : record
                    ? `Deliverable did not pass offline verification (overall: ${record.verificationOverall ?? 'unknown'}, exit ${record.exitCode ?? 2}). It is held outside the approved queue.`
                    : ''}
              </Dialog.Description>
            </div>
            <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
          </div>
          {record && (
            <div className="sv-quarantine-body">
              <div className="sv-quarantine-meta">
                <StatusBadge tone={approved ? 'pass' : 'fail'}>
                  {approved ? 'Pass · Exit 0' : record.verificationOverall === 'fail' ? 'Fail · Exit 1' : 'Unknown · Exit 2'}
                </StatusBadge>
                {record.txHash && (
                  <span className="sv-payload-meta sv-mono-wrap">tx {record.txHash}</span>
                )}
              </div>
              <div className="sv-findings-list" role="list" aria-label="Verification findings">
                {findings.length > 0 ? (
                  findings.map((f, idx) => (
                    <div className="sv-finding-row" role="listitem" key={idx}>
                      <div className="sv-finding-head">
                        <strong>{f.check ?? f.code ?? `Finding ${idx + 1}`}</strong>
                        {f.status && (
                          <StatusBadge tone={f.status === 'pass' ? 'pass' : f.status === 'fail' ? 'fail' : 'warn'}>
                            {f.status}
                          </StatusBadge>
                        )}
                      </div>
                      {f.code && <span className="sv-payload-meta">{f.code}</span>}
                      <p>{f.detail ?? f.message ?? 'Verification check did not pass.'}</p>
                    </div>
                  ))
                ) : (
                  <p className="sv-empty-msg">No structured check entries were returned in this report.</p>
                )}
              </div>
              {record.state === 'quarantined' && (
                <>
                  <label className="sp-field">
                    <span>Operator note (optional)</span>
                    <input
                      type="text"
                      className="sp-input"
                      value={decisionNote}
                      onChange={(e) => onDecisionNoteChange(e.target.value)}
                      placeholder="Reason for hold or replacement request"
                    />
                  </label>
                  <div className="sv-row sv-dialog-foot">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      disabled={decisionBusy}
                      onClick={() => onDecision(record, 'hold')}
                    >
                      Hold in quarantine
                    </button>
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-sm"
                      disabled={decisionBusy}
                      onClick={() => onDecision(record, 'request_replacement')}
                    >
                      Request replacement
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function AgentEscalationDialog({
  escalation,
  reviewSymbol,
  activeSmartAccount,
  onDismiss,
  onReviewManual,
}: {
  escalation: HumanApprovalRequiredError | null
  reviewSymbol: 'XLM' | 'USDC'
  activeSmartAccount: string | undefined
  onDismiss: () => void
  onReviewManual: ((handoff: ManualReviewHandoff) => void) | undefined
}) {
  return (
    <Dialog.Root
      open={Boolean(escalation)}
      onOpenChange={(open) => {
        if (!open) onDismiss()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector action-dialog">
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>Human approval required (409)</Dialog.Title>
              <Dialog.Description>
                Automated agent procurement halted before signing or spending. Zero funds moved.
              </Dialog.Description>
            </div>
            <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
          </div>
          {escalation && (
            <div className="sv-escalation-body">
              <div className="sp-alert sp-alert-fail sv-alert">
                <span>
                  <strong>{REASON_LABELS[escalation.reason]}</strong> · {escalation.message}
                </span>
              </div>
              <dl className="sv-escalation-dl">
                <div>
                  <dt>Spend status</dt>
                  <dd>Zero spend executed</dd>
                </div>
                {escalation.stemId && (
                  <div>
                    <dt>Recording</dt>
                    <dd>{escalation.stemId}</dd>
                  </div>
                )}
                {escalation.amountUnits && (
                  <div>
                    <dt>Requested price</dt>
                    <dd>{formatAssetAmount(escalation.amountUnits, reviewSymbol)} {reviewSymbol}</dd>
                  </div>
                )}
                {escalation.remainingCapUnits && (
                  <div>
                    <dt>Remaining delegated cap</dt>
                    <dd>{formatAssetAmount(escalation.remainingCapUnits, reviewSymbol)} {reviewSymbol}</dd>
                  </div>
                )}
                {escalation.payee && (
                  <div>
                    <dt>Payee</dt>
                    <dd className="sv-mono-wrap">{escalation.payee}</dd>
                  </div>
                )}
                {escalation.requiredRightsMask !== undefined && (
                  <div>
                    <dt>Required rights</dt>
                    <dd>{formatRights(escalation.requiredRightsMask)}</dd>
                  </div>
                )}
                {escalation.privateOffer && (
                  <div>
                    <dt>Offer type</dt>
                    <dd>Private negotiated offer (root passkey / manual signing required)</dd>
                  </div>
                )}
              </dl>
              <div className="sv-row sv-dialog-foot">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={onDismiss}
                >
                  Keep blocked
                </button>
                <button
                  type="button"
                  className="fc-btn fc-btn-primary fc-btn-sm"
                  onClick={() => {
                    const smartAccountId = escalation.smartAccount ?? activeSmartAccount
                    const handoffBase: ManualReviewHandoff = {
                      ...(escalation.procurementId ? { procurementId: escalation.procurementId } : {}),
                      reason: escalation.reason,
                      message: escalation.message,
                      ...(escalation.stemId ? { stemId: escalation.stemId } : {}),
                      ...(escalation.asset ? { asset: escalation.asset } : {}),
                      items: escalation.items,
                      assetSymbol: reviewSymbol,
                      ...(escalation.amountUnits ? { amountUnits: escalation.amountUnits } : {}),
                      ...(escalation.remainingCapUnits ? { remainingCapUnits: escalation.remainingCapUnits } : {}),
                      ...(escalation.payee ? { payee: escalation.payee } : {}),
                      ...(escalation.requiredRightsMask !== undefined ? { requiredRightsMask: escalation.requiredRightsMask } : {}),
                      ...(escalation.privateOffer !== undefined ? { privateOffer: escalation.privateOffer } : {}),
                      ...(smartAccountId ? { smartAccount: smartAccountId } : {}),
                      savedAt: new Date().toISOString(),
                    }
                    void (async () => {
                      const acct = smartAccountId ? await db.smartAccounts.get(smartAccountId).catch(() => undefined) : undefined
                      const handoff: ManualReviewHandoff = {
                        ...handoffBase,
                        ...(acct?.campaignId ? { campaignId: acct.campaignId } : {}),
                      }
                      saveManualReview(handoff)
                      onDismiss()
                      onReviewManual?.(handoff)
                    })()
                  }}
                >
                  Review and sign manually
                </button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
