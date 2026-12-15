import { liveQuery } from 'dexie'
import { useEffect, useMemo, useState } from 'react'
import { db, type OrderRecord } from '../orders/db'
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

const messages: Record<string,string> = {
  pending_rpc: 'Waiting for transaction metadata.',
  waiting_archive: 'Waiting for the next archive checkpoint.',
  assembling: 'The collector is assembling the evidence.',
  unavailable: 'The collector is unavailable. Collection will resume automatically.',
  invalid: 'The receipt failed local verification. Check the trust files or import another copy.',
  blocked: 'The collector cannot provide this receipt. Retry collection or use a saved file.',
}

function download(txHash:string, bundle: Uint8Array) {
  const link = document.createElement('a')
  link.download = 'receipt-' + txHash + '.json'
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bundle)], {type:'application/json'}))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

async function readLocal(profile:string, txHash:string) {
  const id: [string,string] = [profile,txHash]
  const [job,proof] = await Promise.all([db.jobs.get(id),db.proofs.get(id)])
  return {profile,txHash,job,bundle:proof?.bundle}
}

export function ReceiptPanel(props: Props) {
  const {order, policy, validators, client, onContinue} = props
  const {txHash,profile} = order
  const [local,setLocal] = useState<Awaited<ReturnType<typeof readLocal>>>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [now,setNow] = useState(Date.now)
  const controller = useMemo(() => new AbortController(), [profile,txHash,policy,validators])
  useEffect(() => {
    if (!txHash) return
    const sub = liveQuery(() => readLocal(profile,txHash)).subscribe({
      next: setLocal, error: () => setError('Could not read local evidence.'),
    })
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(timer); sub.unsubscribe(); controller.abort() }
  },[profile,txHash,controller])

  const {job,bundle} = local?.txHash === txHash && local?.profile === profile ? local : {}
  // Recompute with the currently selected trust files, including on reopen.
  const result = useMemo(() => {
    if (!bundle || !txHash) return
    try {
      return verifyReceipt(order,txHash,bundle,policy,validators)
    } catch {
      return
    }
  },[bundle,txHash,order,policy,validators])

  if (!txHash || !['paid','ready','reconciling'].includes(order.status)) return null
  if (result && bundle) return <section>
    <h2>Ready offline</h2>
    <p>Verified on {profile} · Ledger {result.ledger} · {new Date(Number(result.closeTime) * 1000).toISOString()}</p>
    <p>Transaction <code>{txHash}</code></p>
    <ol>{order.purchase.items.map(item => <li key={item.slot}>
      {['Drums','Bass','Keys'][item.slot]} · {formatXlm(item.price)} XLM to <code>{item.payee}</code>
    </li>)}</ol>
    <p>Keep a private copy. The collector deletes completed receipts after 14 days.</p>
    <button type="button" onClick={() => download(txHash,bundle)}>Download private receipt</button>
    <button type="button" onClick={onContinue}>Continue to studio</button>
  </section>

  const retryIn = Math.max(0, Math.ceil(((job?.nextAt ?? 0) - now) / 1000))
  async function retry() {
    if (busy || retryIn) return
    setBusy(true)
    setError('')
    try {
      await collectOnce(order,policy,validators,client,controller.signal,true)
    } catch {
      if (!controller.signal.aborted) setError('Could not resume collection. Check local storage.')
    } finally {
      setBusy(false)
    }
  }

  return <section>
    {order.status !== 'reconciling' && <>
      <h2>Paid · Collecting evidence</h2>
      <p>Transaction <code>{txHash}</code></p>
      <p role="status">{bundle
        ? 'Saved evidence failed verification under the current trust files. Check the policy and validator snapshot.'
        : (job && messages[job.state]) || 'Checking for locally verifiable evidence…'}</p>
      {job && now - job.startedAt >= stalledAfter &&
        <p>Collection has taken over 15 minutes. Keep the journal and return later. No additional payment is needed.</p>}
      {order.status === 'paid' && <button type="button" disabled={busy || retryIn > 0} onClick={retry}>
        Retry evidence collection{retryIn ? ' in ' + retryIn + ' s' : ''}
      </button>}
    </>}
    {error && <p role="alert">{error}</p>}
    <Recovery key={order.key + txHash} order={order} policy={policy} validators={validators}/>
  </section>
}
