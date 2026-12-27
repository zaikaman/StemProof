import { formatAssetAmount } from '../orders/money'
import type { ManualReviewHandoff } from './manualReview'
import '../workspace/campaigns.css'

const HANDOFF_RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

function formatHandoffRights(mask: number): string {
  if (mask === 0) return 'Any granted flags'
  const active = HANDOFF_RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, label]) => label)
  return active.length > 0 ? active.join(', ') : `Mask ${mask}`
}

export function ManualReviewDetails({ handoff }: { handoff: ManualReviewHandoff }) {
  return (
    <div className="cp-id-strip">
      {handoff.stemId && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Recording</span>
          <strong>{handoff.stemId}</strong>
        </div>
      )}
      {handoff.amountUnits && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Requested price</span>
          <strong className="cp-mono">
            {formatAssetAmount(handoff.amountUnits, handoff.assetSymbol)} {handoff.assetSymbol}
          </strong>
        </div>
      )}
      {handoff.requiredRightsMask !== undefined && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Required rights</span>
          <span>{formatHandoffRights(handoff.requiredRightsMask)}</span>
        </div>
      )}
      {handoff.payee && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Payee</span>
          <code className="cp-wallet-code">{handoff.payee}</code>
        </div>
      )}
      {handoff.privateOffer && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Offer type</span>
          <span>Private negotiated offer</span>
        </div>
      )}
      {handoff.campaignId && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Campaign</span>
          <code className="cp-wallet-code">{handoff.campaignId}</code>
        </div>
      )}
      {handoff.smartAccount && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Smart account</span>
          <code className="cp-wallet-code">{handoff.smartAccount}</code>
        </div>
      )}
      {handoff.procurementId && (
        <div className="cp-id-cell">
          <span className="cp-id-label">Procurement</span>
          <code className="cp-wallet-code">{handoff.procurementId}</code>
        </div>
      )}
    </div>
  )
}
