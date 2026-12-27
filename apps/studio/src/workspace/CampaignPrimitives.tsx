import {
  IconWallet,
  Pagination,
  SleevePrint,
  StatusBadge,
  formatAudioTime,
  usePagination,
  type ProducerReview,
} from '@stemproof/ui'
import { ManualReviewDetails } from '../supervisor/ManualReviewDetails'
import type { ManualReviewHandoff } from '../supervisor/manualReview'
import type { Campaign } from './campaign'
import { primary, secondary } from './campaignViewHelpers'

export function CampaignArt({ campaign: c }: { campaign: Campaign }) {
  const slipIds =
    c.orders.length > 0
      ? c.orders.slice(0, 2).map((o) => o.editionDigest ?? o.digest ?? o.txHash)
      : c.mixes
          .filter((m) => !m.parent)
          .slice(0, 2)
          .map((m) => m.session.sources[0]?.id ?? m.id)

  if (!slipIds.length) {
    return (
      <div className="cp-art cp-art-single" aria-hidden="true">
        <SleevePrint id={c.id} />
      </div>
    )
  }

  return (
    <div className="cp-art cp-art-folio" data-count={slipIds.length} aria-hidden="true">
      {slipIds.map((id, idx) => (
        <div className="cp-art-slip" key={id + '-' + idx}>
          <SleevePrint id={id} />
        </div>
      ))}
      <div className="cp-art-cover">
        <SleevePrint id={c.id} />
      </div>
    </div>
  )
}

export function CampaignReviewComments({
  review: r,
  comments,
}: {
  review: ProducerReview
  comments: ProducerReview['comments']
}) {
  const paged = usePagination(comments, { defaultPageSize: 8, resetKey: r.id })
  if (!comments.length) return null
  return (
    <div className="cp-comments">
      {paged.items.map((k) => (
        <div className="cp-comment" key={k.id}>
          <div className="cp-comment-head">
            <strong>{r.versions.find((v) => v.id === k.versionId)?.label}</strong>
            <span className="cp-id-pill">{formatAudioTime(k.timestampMs / 1000)}</span>
            <span className="cp-muted">{k.authorName}</span>
          </div>
          <p>{k.body}</p>
        </div>
      ))}
      <Pagination
        compact
        page={paged.page}
        pageSize={paged.pageSize}
        totalItems={paged.totalItems}
        onPageChange={paged.setPage}
        label="Open review comments pagination"
        itemLabel={['comment', 'comments']}
      />
    </div>
  )
}

export function PayoutSplit({ payees }: { payees: Map<string, bigint> }) {
  const entries = Array.from(payees.entries()).filter(([, amount]) => amount > 0n)
  if (entries.length < 2) return null
  return (
    <div className="cp-split" aria-hidden="true">
      {entries.map(([addr, amount], i) => (
        <span key={addr} data-slot={i % 3} style={{ flexGrow: Number(amount) }} />
      ))}
    </div>
  )
}

const HANDOFF_REASON_LABELS: Record<ManualReviewHandoff['reason'], string> = {
  private_offer: 'Private negotiated offer',
  rights_escalation: 'Rights escalation requested',
  rights_mask_mismatch: 'Required rights mask mismatch',
  over_per_order_cap: 'Exceeds per-order spend limit',
  over_cumulative_cap: 'Exceeds remaining campaign cap',
  delegate_expired: 'Delegate grant expired',
  delegate_revoked: 'Delegate grant revoked',
  delegate_paused: 'Delegate paused by operator',
  account_inactive: 'Campaign smart account inactive',
}

export function ManualReviewCard({
  handoff,
  hasWallet,
  onConnect,
  onDismiss,
}: {
  handoff: ManualReviewHandoff
  hasWallet: boolean
  onConnect: () => void
  onDismiss: () => void
}) {
  return (
    <section className="cp-card" aria-label="Manual review required">
      <div className="cp-card-head">
        <div>
          <h2>Manual review required</h2>
          <p className="cp-muted">
            {HANDOFF_REASON_LABELS[handoff.reason]} · {handoff.message}
          </p>
        </div>
        <StatusBadge tone="warn">Zero spend executed</StatusBadge>
      </div>
      <ManualReviewDetails handoff={handoff} />
      <div className="cp-tools" style={{ marginTop: 12 }}>
        {!hasWallet && location.protocol !== 'file:' && (
          <button type="button" className={primary} onClick={onConnect}>
            <IconWallet size={14} />
            Connect paying wallet
          </button>
        )}
        <a className={hasWallet ? primary : secondary}
          href={'#studio?procurement=' + encodeURIComponent(handoff.procurementId ?? '')}>
          Open Studio to sign manually
        </a>
        <button type="button" className={secondary} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </section>
  )
}
