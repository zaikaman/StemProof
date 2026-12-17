import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { Fingerprint, GridTick, SleevePrint, IconUpload, StatusBadge, type BadgeTone } from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'
import type { Policy } from '@stemproof/stellar'
import { ReceiptError, type ReceiptClient } from '../receipts/client'
import { db, type OrderRecord } from './db'
import { formatXlm, totalStroops } from './money'
import { labels } from './PaymentStatus'
import { reconcile } from './reconcile'
import { exportRecovery, importRecovery, recoveryLimit } from './recoveryFile'
import type { Status } from './state'

export function readRegistration(client: ReceiptClient) {
  return async (profile: string, hash: string) => {
    try {
      return await client.status(profile, hash)
    } catch (error) {
      if (error instanceof ReceiptError && error.status === 404) return null
      throw error
    }
  }
}

function download(data: Uint8Array<ArrayBuffer>, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

function statusTone(status: Status): BadgeTone {
  if (status === 'ready') return 'pass'
  if (status === 'failed') return 'fail'
  if (status === 'paid' || status === 'pending' || status === 'reconciling') return 'info'
  if (status === 'signed_unsent' || status === 'registered' || status === 'awaiting_wallet') return 'warn'
  return 'neutral'
}

function JournalDownload({ order, policy }: { order: OrderRecord; policy: Policy }) {
  const [parts, setParts] = useState<Uint8Array<ArrayBuffer>[]>([])
  const [message, setMessage] = useState('')
  const name = 'stemproof-recovery-' + order.purchase.orderId

  async function prepare() {
    try {
      setMessage('')
      const snapshots = await exportRecovery(order.key, policy)
      if (snapshots.length === 1) download(snapshots[0]!, name + '.json')
      else setParts(snapshots)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not export this journal.')
    }
  }

  return (
    <div className="journal-download">
      <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => void prepare()}>
        Download private journal
      </button>
      {message && (
        <p role="alert" className="sp-alert sp-alert-fail mt-2">
          {message}
        </p>
      )}
      {parts.length > 0 && (
        <div className="mt-2">
          <p className="sp-field-hint">Save all {parts.length} parts.</p>
          <div className="flex flex-wrap gap-2 mt-1">
            {parts.map((data, i) => (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                key={i}
                onClick={() => download(data, name + '-' + (i + 1) + '.json')}
              >
                Part {i + 1}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

interface Props {
  policy: Policy
  client: ReceiptClient
  onSelect(key: string): void
}

export function OrderHistory({ policy, client, onSelect }: Props) {
  const [orders, setOrders] = useState<OrderRecord[]>([])
  const [message, setMessage] = useState('')
  const [importError, setImportError] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    const read = () => db.orders.where('profile').equals(policy.epoch).reverse().sortBy('updatedAt')
    const subscription = liveQuery(read).subscribe({
      next: setOrders,
      error: () => setMessage('Local order history is unavailable.'),
    })
    // One startup pass only. A live subscription must never trigger resubmission
    // or invalidate a wallet request in progress in another tab.
    async function restore() {
      // Offline review uses the saved journal and independently supplied receipt.
      if (navigator.onLine === false) return
      for (const row of await read()) {
        if (!active) break
        if (row.status === 'pending' || row.status === 'reconciling') {
          try {
            await reconcile(row.key, readRegistration(client))
          } catch {
            if (active) setMessage('Some payments still need checking.')
          }
        }
      }
    }
    void restore().catch(() => setMessage('Could not reopen local orders.'))
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [policy.epoch, client])

  async function restoreFile(file: File) {
    setBusy(true)
    setImportError(false)
    setMessage('')
    try {
      if (!file.size || file.size > recoveryLimit) throw Error('Choose a recovery file up to 16 MiB.')
      const order = await importRecovery(new Uint8Array(await file.arrayBuffer()), policy)
      onSelect(order.key)
      setMessage('Journal imported. Recheck the original payment.')
    } catch (error) {
      setImportError(true)
      setMessage(
        'Journal import failed. Check the original file and selected policy. ' +
          (error instanceof Error && !(error instanceof SyntaxError)
            ? error.message
            : 'Invalid recovery file.'),
      )
    } finally {
      setBusy(false)
    }
  }

  const visible = orders.filter((row) => row.profile === policy.epoch)

  return (
    <section aria-label="Order history" className="order-archive">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="section-top">
          <div>
            <h2>Order history</h2>
            <p className="section-lead">Private agreements and signed transactions in this browser.</p>
          </div>
          <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
            <input
              type="file"
              disabled={busy}
              accept=".json"
              className="sr-only-file"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void restoreFile(file)
              }}
            />
            <IconUpload size={13} />
            <span>Import recovery journal</span>
          </label>
        </div>

        {message && (
          <p
            role={importError ? 'alert' : 'status'}
            className={'sp-alert mt-3 ' + (importError ? 'sp-alert-fail' : 'sp-alert-info')}
          >
            {message}
          </p>
        )}
      </div>

      {!visible.length ? (
        <div className="fc-empty-band">
          <div className="record-crate" aria-hidden="true">
            <span className="master-art" />
            <SleevePrint id={policy.policyId} />
            <span className="crate-front">
              <Mark />
            </span>
          </div>
          <p>No saved orders for {policy.epoch}</p>
          <p className="sp-field-hint">
            Choose New project to prepare your first requests. Returning after a browser reset? Import your
            recovery journal to check a previous payment.
          </p>
        </div>
      ) : (
        <div className="orders-table-wrap">
          {visible.map((row) => {
            const total = totalStroops(row.purchase.items.map((item) => item.price))
            return (
              <article key={row.key} className="fc-band fc-band-tight order-hairline-row">
                <div className="order-row-top">
                  <div className="flex items-center gap-2 flex-wrap">
                    <SleevePrint id={row.purchase.orderId} />
                    <StatusBadge tone={statusTone(row.status)}>{labels[row.status]}</StatusBadge>
                    <Fingerprint label="Order ID" value={row.purchase.orderId} />
                    {row.txHash && <Fingerprint label="Transaction hash" value={row.txHash} />}
                  </div>
                  <strong className="sp-mono">{formatXlm(total)} XLM</strong>
                </div>

                <div className="order-row-bottom mt-2">
                  <span className="sp-field-hint">
                    Created {new Date(row.createdAt).toLocaleString()} · Checked{' '}
                    {row.checkedAt ? new Date(row.checkedAt).toLocaleString() : 'never'}
                  </span>
                  <div className="order-row-actions">
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-sm"
                      onClick={() => onSelect(row.key)}
                    >
                      {['ready', 'paid'].includes(row.status) ? 'Open evidence' : 'Resume order'}
                    </button>
                    {row.txHash && <JournalDownload key={row.revision} order={row} policy={policy} />}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
