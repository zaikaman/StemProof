import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import type { Policy } from '@stemproof/stellar'
import { ReceiptError, type ReceiptClient } from '../receipts/client'
import { db, type OrderRecord } from './db'
import { labels } from './PaymentStatus'
import { reconcile } from './reconcile'
import { exportRecovery, importRecovery, recoveryLimit } from './recoveryFile'

export function readRegistration(client: ReceiptClient) {
  return async (profile: string, hash: string) => {
    try { return await client.status(profile, hash) }
    catch (error) {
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

function JournalDownload({ order, policy }: { order: OrderRecord, policy: Policy }) {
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
  return <>
    <button type="button" onClick={() => void prepare()}>Download private journal</button>
    {message && <p role="alert">{message}</p>}
    {parts.length > 0 && <div>
      <p>Save all {parts.length} parts to preserve the full history.</p>
      {parts.map((data, i) =>
        <button type="button" key={i} onClick={() => download(data, name + '-' + (i+1) + '.json')}>
          Save part {i+1}
        </button>)}
    </div>}
  </>
}

interface Props {
  policy: Policy
  client: ReceiptClient
  onSelect(key: string): void
}

export function OrderHistory({ policy, client, onSelect }: Props) {
  const [orders, setOrders] = useState<OrderRecord[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    const read = () => db.orders.where('profile').equals(policy.epoch).reverse().sortBy('updatedAt')
    const subscription = liveQuery(read).subscribe({
      next: setOrders,
      error: () => setMessage('Local order history is unavailable. Check browser storage.'),
    })
    // One startup pass only. A live subscription must never trigger resubmission
    // or invalidate a wallet request in progress in another tab.
    async function restore() {
      for (const row of await read()) {
        if (!active) break
        if (row.status === 'pending' || row.status === 'reconciling') {
          try { await reconcile(row.key, readRegistration(client)) }
          catch { if (active) setMessage('Some payments still need checking. Open the order to retry.') }
        }
      }
    }
    void restore().catch(() => setMessage('Could not reopen local orders.'))
    return () => { active = false; subscription.unsubscribe() }
  }, [policy.epoch, client])

  async function restoreFile(file: File) {
    setBusy(true)
    setMessage('')
    try {
      if (!file.size || file.size > recoveryLimit) throw Error('Choose a recovery file up to 16 MiB.')
      const order = await importRecovery(new Uint8Array(await file.arrayBuffer()), policy)
      onSelect(order.key)
      setMessage('Journal imported. Recheck the original payment and reattach any missing recordings.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invalid recovery file.')
    } finally { setBusy(false) }
  }

  return <section aria-label="Order history">
    <h2>Order history</h2>
    <p>Journals contain private agreements and signed transactions. Store all parts securely before clearing browser data.
      Importing a journal never sends a payment.</p>
    <label>Import recovery journal
      <input type="file" disabled={busy} accept=".json" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void restoreFile(file)
      }} />
    </label>
    {message && <p role="status">{message}</p>}
    {!orders.length && <p>No saved orders for {policy.epoch}.</p>}
    {orders.filter(row => row.profile === policy.epoch).map(row => <article key={row.key}>
      <h3>{labels[row.status]} · {row.profile}</h3>
      <p>Created {new Date(row.createdAt).toLocaleString()} · Last checked {row.checkedAt ? new Date(row.checkedAt).toLocaleString() : 'never'}</p>
      <p>Order <code>{row.purchase.orderId}</code></p>
      {row.txHash && <p>Transaction <code>{row.txHash}</code></p>}
      <button type="button" onClick={() => onSelect(row.key)}>
        {['ready','paid'].includes(row.status) ? 'Open evidence' : 'Resume order'}
      </button>
      {row.txHash && <JournalDownload key={row.revision} order={row} policy={policy} />}
    </article>)}
  </section>
}
