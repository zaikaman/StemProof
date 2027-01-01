import {
  IconClock,
  IconExternalLink,
  SleevePrint,
  StatusBadge,
  formatUtcSeconds,
} from '@stemproof/ui'
import { testnetTxUrl } from '@stemproof/stellar'
import { OrderSummary } from './OrderSummary'
import { formatCredits, orderWindow, orderStatus, pendingStageLabel } from './orderHistory'
import { assetSymbolFor } from './rules'
import { formatAssetAmount, totalStroops } from '../orders/money'
import type { Saved } from './arrangement'
import { licenseStatus } from '../workspace/store'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function Orders({
  orders,
  check,
  renew,
}: {
  renew?: (order: Saved) => void
  orders: Saved[]
  check: (order: Saved) => void
}) {
  return (
    <>
      {orders.map((s) => {
        const status = orderStatus(s)
        const isReady = s.state === 'settled' && Boolean(s.proof)
        const window = orderWindow(s)
        const windowStatus = s.state === 'settled' && window ? licenseStatus(window.from, window.until) : undefined
        const total = totalStroops(s.order.purchase.items.map((i) => i.price))
        const paidItems = s.order.purchase.items.filter((i) => BigInt(i.price) > 0n)
        return (
          <article className="ar-order lib-order" data-status={status.tone} key={s.txHash}>
            <div className="lib-order-main">
              <div className="lib-sleeve" aria-hidden="true">
                <SleevePrint id={s.editionDigest ?? s.digest ?? s.txHash} />
              </div>
              <div className="lib-order-info">
                <div className="lib-order-top">
                  <strong className="lib-order-title">{s.brief.label}</strong>
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  {windowStatus && <StatusBadge tone={windowStatus.tone}>{windowStatus.label}</StatusBadge>}
                </div>
                <span className="lib-order-credits">{formatCredits(s.artists, s.titles, s.ids.length)}</span>
                {paidItems.length > 1 && (
                  <div className="lib-split" aria-hidden="true">
                    {paidItems.map((i) => (
                      <span key={i.slot} data-slot={i.slot % 3} style={{ flexGrow: Number(i.price) }} />
                    ))}
                  </div>
                )}
                <div className="lib-order-meta">
                  <span className="lib-meta-edition">Edition {s.txHash.slice(0, 8)}</span>
                  <span className="lib-meta-item">{new Date(s.created).toLocaleDateString()}</span>
                  {window && (
                    <span className="lib-meta-item">
                      <IconClock size={12} />
                      Ends {formatUtcSeconds(window.until)}
                    </span>
                  )}
                  {s.state === 'pending' && (
                    <span className="lib-meta-item" data-testid="order-lock-ref">
                      Lock {s.txHash.slice(0, 12)}
                      {s.order.purchase.orderId ? ` · Order ${s.order.purchase.orderId.slice(0, 8)}` : ''}
                    </span>
                  )}
                </div>
                {s.state === 'pending' && (
                  <p className="sp-field-hint" role="note">
                    {pendingStageLabel(s)}.
                    {Number.isFinite(s.expires) && s.expires > 0
                      ? ` Approval window ends ${formatUtcSeconds(s.expires)}.`
                      : ''}{' '}
                    Do not pay again while this order is unresolved. If private inputs or the archive capture are
                    unavailable, keep this lock reference for recovery.
                  </p>
                )}
              </div>
              <div className="lib-order-side">
                <div className="lib-order-price">
                  <span className="lib-order-amount">
                    {formatAssetAmount(total, assetSymbolFor(s.order.purchase))}
                    <span>{assetSymbolFor(s.order.purchase)}</span>
                  </span>
                  {((s.artists && s.artists.length > 0) || (s.titles && s.titles.length > 0)) && (
                    <span className="lib-order-tracks">
                      {s.ids.length === 1 ? '1 recording' : s.ids.length + ' recordings'}
                    </span>
                  )}
                </div>
                <div className="lib-order-actions">
                  <a className={secondary} href={testnetTxUrl(s.txHash)} target="_blank" rel="noreferrer">
                    View transaction <IconExternalLink size={13} />
                  </a>
                  {s.state === 'settled' && renew && (
                    <button className={secondary} onClick={() => renew(s)}>
                      New campaign
                    </button>
                  )}
                  {s.state !== 'failed' && (
                    <button className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => check(s)}>
                      {isReady ? 'Open delivery' : 'Resume delivery'}
                    </button>
                  )}
                </div>
              </div>
            </div>
            {s.state === 'settled' && (
              <div className="lib-order-evidence">
                <OrderSummary entry={s} />
              </div>
            )}
          </article>
        )
      })}
    </>
  )
}
