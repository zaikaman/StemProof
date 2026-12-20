import { useEffect, useState } from 'react'
import { reviewStatus, type ClientSession, type ProducerReview } from './clientReviews'
import { testnetTxUrl } from './explorer'

export function DeliveryStatus({ review }: { review: ClientSession | ProducerReview }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 10000)
    return () => clearInterval(timer)
  }, [])
  const version = (id: string | null) => {
    const v = review.versions.find(item => item.id === id)
    return v && 'V' + v.versionNumber + ' · ' + v.label
  }
  const licensed = version(review.deliveryVersionId)
  const attached = review.deliverableAllowed && licensed && review.txHash
  const approved = review.status === 'approved'
  const mismatch = approved && review.deliveryVersionId && review.decisionVersionId !== review.deliveryVersionId
  const blocked = 'revoked' in review && review.revoked ? 'Link revoked'
    : !(Date.parse(review.expiresAt) > now) ? 'Link expired'
    : mismatch ? 'Locked · approved a different version'
    : !attached ? 'No licensed file available' : ''
  return <details className="delivery-status">
    <summary>Delivery readiness · {blocked || (approved ? 'Ready for download' : reviewStatus[review.status])}</summary>
    <dl>
      <dt>Approval</dt><dd>{[reviewStatus[review.status], version(review.decisionVersionId)].filter(Boolean).join(' · ')}</dd>
      <dt>License</dt><dd>{licensed ? [licensed, review.campaignLabel].filter(Boolean).join(' · ') : 'No licensed version attached'}</dd>
      <dt>Payment</dt><dd>{attached && review.txHash
        ? <a href={testnetTxUrl(review.txHash)} target="_blank" rel="noreferrer">Settled on Stellar Testnet</a>
        : 'No settlement evidence attached'}</dd>
      <dt>Recording integrity</dt><dd>{attached ? 'Verified at upload' : 'Unchecked'}</dd>
      <dt>Campaign eligibility</dt><dd>{attached ? 'Passed for the supplied brief at upload' : 'Unchecked'}</dd>
      <dt>Independent trust</dt><dd>Confirmation required. Verify with your own brief and trusted settings before use.</dd>
      <dt>Delivery</dt><dd>{blocked || (approved ? 'Matching download available' : 'Download available without approval')}</dd>
    </dl>
  </details>
}
