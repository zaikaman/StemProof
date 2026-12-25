import { useState } from 'react'
import { Pagination, StatusBadge, formatUtcSeconds, usePagination } from '@stemproof/ui'
import { backupMix, restoreMix, type Saved } from './arrangement'
import { pendingStageLabel } from './orderHistory'
import { download } from './api'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function MixRecovery({
  account,
  orders,
  refresh,
  resume,
}: {
  account: string
  orders: Saved[]
  refresh: () => Promise<void>
  resume?: (order: Saved) => void
}) {
  const [message, status] = useState('')
  const [busy, wait] = useState(false)
  const pendingOrders = orders.filter((o) => o.state === 'pending')
  const recoveryPage = usePagination(orders, {
    defaultPageSize: 8,
    resetKey: account,
  })
  return (
    <details className="ar-filters">
      <summary>
        Encrypted purchase recovery
        {pendingOrders.length > 0 ? ` (${pendingOrders.length} locked)` : ''}
      </summary>
      {pendingOrders.length > 0 && (
        <div className="ar-form" role="status" aria-live="polite">
          <p>
            <strong>{pendingOrders.length} unresolved {pendingOrders.length === 1 ? 'order lock' : 'order locks'}.</strong>{' '}
            Check payment status before starting another checkout. Do not pay a second time for the same purchase.
          </p>
          <p className="sp-field-hint">
            The public ledger cannot reconstruct private agreements, campaign briefs, or missing wallet keys, and
            collector captures are retained only for the published window. Keep the order reference and your encrypted
            backup.
          </p>
          {pendingOrders.map((o) => (
            <div className="lib-order-meta" key={'lock-' + o.txHash}>
              <StatusBadge tone="warn">{pendingStageLabel(o)}</StatusBadge>
              <span>
                Lock <code>{o.txHash.slice(0, 12)}</code>
                {o.order.purchase.orderId ? (
                  <>
                    {' · Order '}
                    <code>{o.order.purchase.orderId.slice(0, 8)}</code>
                  </>
                ) : null}
                {Number.isFinite(o.expires) && o.expires > 0 ? ` · Window ${formatUtcSeconds(o.expires)}` : ''}
              </span>
              {resume ? (
                <button
                  type="button"
                  className={secondary}
                  onClick={() => resume(o)}
                  disabled={busy}
                >
                  Resume {o.txHash.slice(0, 8)}
                </button>
              ) : (
                <a className={secondary} href={'#studio?orders=' + encodeURIComponent(o.txHash)}>
                  Resume {o.txHash.slice(0, 8)}
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      <form
        className="ar-form"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          const data = new FormData(form, (e.nativeEvent as SubmitEvent).submitter)
          const password = String(data.get('password'))
          const file = data.get('backup')
          const order = orders.find((o) => o.txHash === data.get('order'))
          wait(true)
          status('')
          try {
            if (order) {
              download('purchase-' + order.txHash.slice(0, 12) + '.sporder', await backupMix(order, password))
              status('Keep the recovery file and passphrase separately.')
            } else if (file instanceof File && file.name) {
              await restoreMix(file, password, account)
              await refresh()
              status('Order restored. Resume delivery to check payment without paying again.')
            } else throw Error('Choose a recovery file or a purchase.')
            form.reset()
          } catch (e) {
            status(e instanceof Error ? e.message : 'Could not recover this purchase.')
          } finally {
            wait(false)
          }
        }}
      >
        <p>
          Use your paying wallet and passphrase on another device. Originals are retrieved during delivery. You
          still need access to the wallet.
        </p>
        <label>
          Passphrase
          <input
            className="sp-input"
            type="password"
            autoComplete="off"
            name="password"
            required
            minLength={8}
            placeholder="At least 8 characters"
          />
        </label>
        <label className={'ar-file ' + secondary}>
          Choose recovery file
          <input
            type="file"
            accept=".sporder"
            name="backup"
            onChange={(e) => status(e.target.files?.[0]?.name ?? '')}
          />
        </label>
        <button className={secondary} disabled={busy}>
          Restore purchase
        </button>
        {recoveryPage.items.map((o) => (
          <button className={secondary} key={o.txHash} name="order" value={o.txHash} disabled={busy}>
            Back up {o.brief.label} · {o.txHash.slice(0, 8)}
          </button>
        ))}
        <Pagination
          compact
          page={recoveryPage.page}
          pageSize={recoveryPage.pageSize}
          totalItems={recoveryPage.totalItems}
          onPageChange={recoveryPage.setPage}
          label="Purchase backups pagination"
          itemLabel={['purchase', 'purchases']}
        />
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  )
}
