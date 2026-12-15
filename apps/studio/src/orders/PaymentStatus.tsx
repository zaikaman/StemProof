import { paymentSummary } from '@stemproof/stellar'
import type { OrderRecord, StoredAttempt } from './db'
import { formatXlm } from './money'
import type { Status } from './state'
import { parts } from '../offers/wire'

// "Ready offline" requires a fresh local verification in ReceiptPanel.
export const labels: Record<Status, string> = {
  draft: 'Draft',
  collecting: 'Collecting signatures',
  approval: 'Ready for review',
  awaiting_wallet: 'Awaiting wallet',
  signed_unsent: 'Waiting for registration',
  registered: 'Registered · Payment unsent',
  pending: 'Pending confirmation',
  reconciling: 'Reconciling payment',
  failed: 'Payment failed or expired',
  paid: 'Paid · Collecting evidence',
  ready: 'Paid · Saved evidence',
}

function Applied({ order, attempt }: { order: OrderRecord, attempt: StoredAttempt }) {
  try {
    const {feeStroops, transfers} = paymentSummary(order, attempt, order.digest)
    return <>
      <p>Ledger {attempt.ledger} · Network fee charged {formatXlm(feeStroops)} XLM</p>
      {transfers.length > 0 && <ul>{transfers.map(payment =>
        <li key={payment.slot}>{parts[payment.slot]} · {formatXlm(payment.price)} XLM to <code>{payment.payee}</code>
          {payment.created && ' · Account created'}
        </li>)}</ul>}
    </>
  } catch {
    return <p>Could not validate the saved result. Recheck the original transaction.</p>
  }
}

export function PaymentStatus({ order, attempts }: { order: OrderRecord, attempts: StoredAttempt[] }) {
  const {status, txHash, candidate} = order
  return <section aria-label="Payment status" className="break-words">
    <h3 role="status">{labels[status]}</h3>
    {txHash && <p>Transaction <code>{txHash}</code></p>}
    {order.reason && <p>{order.reason}</p>}
    {(status === 'signed_unsent' || status === 'registered') &&
      <p>Payment unsent. No network fee charged. Recheck this signed transaction before resuming.</p>}
    {status === 'pending' || status === 'reconciling'
      ? <p>Payment may have reached the ledger. Check the original attempt before taking further action.</p>
      : null}
    {status === 'failed' && <p>Review unchanged terms and a fresh fee before authorizing another attempt.</p>}
    {candidate && ['awaiting_wallet','pending','reconciling','signed_unsent','registered'].includes(status) &&
      <p>Estimated network fee {formatXlm(candidate.feeStroops)} XLM</p>}
    {attempts.map(attempt => {
      const matched = txHash === attempt.txHash && (status === 'paid' || status === 'ready')
      return <div key={attempt.txHash}>
        {txHash !== attempt.txHash && <p>Earlier transaction <code>{attempt.txHash}</code></p>}
        {attempt.imported && !attempt.rpcChecked ? <p>Imported fee and account changes remain unconfirmed.</p> :
          matched || attempt.stage === 'failed' ? <Applied order={order} attempt={attempt} /> : null}
      </div>
    })}
  </section>
}
