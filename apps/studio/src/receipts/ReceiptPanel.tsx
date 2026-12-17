import { liveQuery } from 'dexie'
import { useEffect, useMemo, useState } from 'react'
import { Fingerprint, IconDownload, SleevePrint, Spinner, StatusBadge } from '@stemproof/ui'
import { db, type OrderRecord } from '../orders/db'
import { SharePayment } from '../orders/PaymentStatus'
import { formatXlm } from '../orders/money'
import type { ReceiptClient } from './client'
import { collectOnce, stalledAfter } from './collect'
import { Recovery } from './Recovery'
import { verifyReceipt } from './verify'

interface Props {
  order: OrderRecord
  policy: Uint8Array
  validators: Uint8Array
  client: ReceiptClient
  onContinue: () => void
}

const messages: Record<string, string> = {
  pending_rpc: 'Waiting for transaction metadata.',
  waiting_archive: 'Waiting for the next archive checkpoint.',
  assembling: 'The collector is assembling the evidence.',
  unavailable: 'The collector is unavailable. Collection will resume automatically.',
  invalid: 'The receipt failed local verification. Check the trust files or import another copy.',
  blocked: 'The collector cannot provide this receipt. Retry collection or use a saved file.',
}

function download(txHash: string, bundle: Uint8Array) {
  const link = document.createElement('a')
  link.download = 'receipt-' + txHash + '.json'
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bundle)], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}

async function readLocal(profile: string, txHash: string) {
  const id: [string, string] = [profile, txHash]
  const [job, proof] = await Promise.all([db.jobs.get(id), db.proofs.get(id)])
  return { profile, txHash, job, bundle: proof?.bundle }
}

export function ReceiptPanel(props: Props) {
  const { order, policy, validators, client, onContinue } = props
  const { txHash, profile } = order
  const [local, setLocal] = useState<Awaited<ReturnType<typeof readLocal>>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const controller = useMemo(() => new AbortController(), [profile, txHash, policy, validators])

  useEffect(() => {
    if (!txHash) return
    const sub = liveQuery(() => readLocal(profile, txHash)).subscribe({
      next: setLocal,
      error: () => setError('Could not read local evidence.'),
    })
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(timer)
      sub.unsubscribe()
      controller.abort()
    }
  }, [profile, txHash, controller])

  const { job, bundle } = local?.txHash === txHash && local?.profile === profile ? local : {}
  // Recompute with the currently selected trust files, including on reopen.
  const result = useMemo(() => {
    if (!bundle || !txHash) return
    try {
      return verifyReceipt(order, txHash, bundle, policy, validators)
    } catch {
      return
    }
  }, [bundle, txHash, order, policy, validators])

  if (!txHash || !['paid', 'ready', 'reconciling'].includes(order.status)) return null

  if (result && bundle) {
    return (
      <section className="fc-band">
        <div className="sp-card sp-alert-pass">
          <div className="section-head">
            <div>
              <div className="project-identity">
                <SleevePrint id={order.purchase.orderId} />
                <h2>Ready offline</h2>
              </div>
              <p className="sp-field-hint">
                Verified on {profile} · Ledger {result.ledger} · {new Date(Number(result.closeTime) * 1000).toISOString()}
              </p>
            </div>
            <StatusBadge tone="pass">Proof verified</StatusBadge>
          </div>

          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <span className="sp-field-hint">Transaction</span>
            <Fingerprint label="Verified transaction" value={txHash} />
          </div>

          {order.status === 'ready' && <SharePayment order={order} ledger={result.ledger} />}
          <div className="overflow-x-auto mt-3">
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Part</th>
                  <th>Destination</th>
                  <th className="col-num">Paid</th>
                </tr>
              </thead>
              <tbody>
                {order.purchase.items.map((item) => (
                  <tr key={item.slot}>
                    <td><strong>{['Drums', 'Bass', 'Keys'][item.slot]}</strong></td>
                    <td><code className="sp-mono text-xs">{item.payee}</code></td>
                    <td className="sp-mono col-num">{formatXlm(item.price)} XLM</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="sp-field-hint mt-3">
            Keep a private copy. The collector deletes completed receipts after 14 days.
          </p>

          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" className="fc-btn fc-btn-primary" onClick={() => download(txHash, bundle)}>
              <IconDownload size={14} />
              <span>Download private receipt</span>
            </button>
            <button type="button" className="fc-btn fc-btn-secondary" onClick={onContinue}>
              Continue to studio
            </button>
          </div>
        </div>
      </section>
    )
  }

  const retryIn = Math.max(0, Math.ceil(((job?.nextAt ?? 0) - now) / 1000))
  async function retry() {
    if (busy || retryIn) return
    setBusy(true)
    setError('')
    try {
      await collectOnce(order, policy, validators, client, controller.signal, true)
    } catch {
      if (!controller.signal.aborted) setError('Could not resume collection. Check local storage.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="fc-band">
      {order.status !== 'reconciling' && (
        <>
          <div className="section-head">
            <h2>Paid · Collecting evidence</h2>
            <StatusBadge tone="info">{job?.state || 'pending'}</StatusBadge>
          </div>
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <span className="sp-field-hint">Transaction</span>
            <code className="sp-mono text-xs break-all">{txHash}</code>
          </div>
          <p role="status" className="sp-alert sp-alert-info sp-alert-loading mt-3">
            {!bundle && job?.state !== 'blocked' && <Spinner size={14} />}
            <span>
              {bundle
                ? 'Saved evidence failed verification under the current trust files. Check the policy and validator snapshot.'
                : (job && messages[job.state]) || 'Checking for locally verifiable evidence…'}
            </span>
          </p>
          {job && now - job.startedAt >= stalledAfter && (
            <p className="sp-alert sp-alert-warn mt-2">
              Collection has taken over 15 minutes. Keep the journal and return later.
            </p>
          )}
          {order.status === 'paid' && (
            <div className="mt-3">
              <button
                type="button"
                className="fc-btn fc-btn-secondary"
                disabled={busy || retryIn > 0}
                onClick={retry}
              >
                Retry evidence collection{retryIn ? ' in ' + retryIn + ' s' : ''}
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}
      <Recovery key={order.key + txHash} order={order} policy={policy} validators={validators} />
    </section>
  )
}
