import type { ProducerReview } from '@stemproof/ui'

type Review = Pick<ProducerReview,
  'id' | 'editionDigest' | 'txHash' | 'deliveryVersionId' | 'decisionVersionId' | 'decidedAt' | 'status' | 'decisions'
>

// Review links have independent version IDs. Rank decisions across links before
// comparing the selected preview with the delivery on its own link.
export function deliveryDecision(reviews: Review[], edition: string, txHash: string, order: string) {
  const decisions = reviews.filter(r =>
    r.editionDigest === edition && r.txHash === txHash && r.status !== 'pending',
  )
  if (decisions.some(r => !r.decidedAt || !Number.isFinite(Date.parse(r.decidedAt)))) return 'Unknown'
  const [latest, next] = decisions.sort((a, b) => Date.parse(b.decidedAt!) - Date.parse(a.decidedAt!))
  if (!latest || (next && Date.parse(next.decidedAt!) === Date.parse(latest.decidedAt!))) return 'Unknown'

  const receipt = latest.decisions?.at(-1)?.receipt
  const event = receipt?.event
  if (
    !latest.deliveryVersionId || !latest.decisionVersionId || !event ||
    event.reviewId !== latest.id || event.versionId !== latest.decisionVersionId ||
    event.decision !== latest.status || Date.parse(receipt.decidedAt) !== Date.parse(latest.decidedAt!)
  ) return 'Unknown'

  const label = latest.status === 'approved' ? 'Approved' : 'Changes requested'
  const date = ' on ' + latest.decidedAt
  if (latest.decisionVersionId !== latest.deliveryVersionId)
    return 'Latest decision concerns a different preview. ' + label + date + '. Delivery approval unknown.'
  if (event.orderDigest !== order || event.editionDigest !== edition) return 'Unknown'
  return { status: latest.status, label, date }
}

export function latestDecision(reviews: Review[], edition: string, txHash: string, order: string) {
  const result = deliveryDecision(reviews, edition, txHash, order)
  if (typeof result === 'string') return result
  return 'Latest recorded decision for the delivery preview. ' + result.label + result.date + '. Check delivery access separately.'
}
