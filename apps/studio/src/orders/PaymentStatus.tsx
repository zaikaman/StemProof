import { useContext } from 'react'
import { ShareContext } from '../shareContext'
import { Fingerprint, IconArrowRight, StatusBadge, type BadgeTone } from '@stemproof/ui'
import { paymentSummary } from '@stemproof/stellar'
import type { OrderRecord, StoredAttempt } from './db'
import { formatXlm } from './money'
import type { Status } from './state'
import { encodeUpdate, progress, readUpdate } from './paymentUpdate'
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

function toneFor(status: Status): BadgeTone {
  if (status === 'ready') return 'pass'
  if (status === 'failed') return 'fail'
  if (status === 'paid' || status === 'pending' || status === 'reconciling') return 'info'
  if (status === 'signed_unsent' || status === 'registered' || status === 'awaiting_wallet') return 'warn'
  return 'neutral'
}

function Applied({ order, attempt }: { order: OrderRecord; attempt: StoredAttempt }) {
  try {
    const { feeStroops, transfers } = paymentSummary(order, attempt, order.digest)
    return (
      <div className="attempt-applied mt-2">
        <p className="sp-field-hint">
          Ledger <span className="sp-mono">{attempt.ledger}</span> · Network fee charged{' '}
          <span className="sp-mono">{formatXlm(feeStroops)} XLM</span>
        </p>
        {transfers.length > 0 && (
          <ul className="attempt-transfers mt-2">
            {transfers.map((payment) => (
              <li key={payment.slot}>
                <strong className="capitalize">{parts[payment.slot]}</strong> ·{' '}
                <span className="sp-mono">{formatXlm(payment.price)} XLM</span> to{' '}
                <code className="sp-mono">{payment.payee}</code>
                {payment.created && (
                  <StatusBadge tone="info" className="ml-2">
                    Account created
                  </StatusBadge>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  } catch {
    return (
      <p className="sp-alert sp-alert-warn mt-2">
        Could not validate the saved result. Recheck the original transaction.
      </p>
    )
  }
}

export function SharePayment({ order, ledger }: { order: OrderRecord; ledger?: number }) {
  const share = useContext(ShareContext)
  if (!share || !order.txHash || !progress(order.status)) return null
  return (
    <div className="mt-2 flex items-center gap-2 flex-wrap">
      {parts.map((part, slot) => (
        <button key={part} type="button" className="sp-link-btn"
          onClick={() => share({ part, kind: 'payment', read: () => encodeUpdate(order, slot, ledger) })}>
          Share {ledger ? 'verified' : progress(order.status)} update with {part}
        </button>
      ))}
    </div>
  )
}

export function ContributorPayment({ update }: { update: ReturnType<typeof readUpdate> }) {
  return (
    <div className="break-words space-y-1.5">
      <strong>Producer’s testnet update</strong>
      {'state' in update && (
        <>
          <p>{update.part} · {update.state === 'failed' ? 'failed or expired' : update.state}
            {update.ledger && ' on ledger ' + update.ledger}</p>
          <p>Expected payout · {formatXlm(update.price)} XLM</p>
          <p>Destination <code className="break-all">{update.payee}</code></p>
          <p>Order <code className="break-all">{update.orderId}</code></p>
        </>
      )}
      <p>Transaction <code className="break-all">{update.txHash}</code></p>
      <p className="sp-field-hint mt-2">This message alone cannot prove payment. Check your address and amount
        against the delivered WAV and independent trust files.</p>
      <a className="fc-btn fc-btn-secondary fc-btn-sm mt-2" href="#verify">
        <span>Check the delivered WAV</span>
        <IconArrowRight size={14} />
      </a>
    </div>
  )
}

export function PaymentStatus({ order, attempts }: { order: OrderRecord; attempts: StoredAttempt[] }) {
  const { status, txHash, candidate } = order
  return (
    <section aria-label="Payment status" className="fc-band fc-band-tight break-words">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 role="status">{labels[status]}</h3>
        <StatusBadge tone={toneFor(status)}>Status</StatusBadge>
      </div>

      {txHash && (
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <span className="sp-field-hint">Transaction</span>
          <code className="sp-mono break-all text-xs">{txHash}</code>
          <Fingerprint label="Transaction hash" value={txHash} />
          {status !== 'ready' && <SharePayment order={order} />}
        </div>
      )}

      {order.reason && <p className="sp-alert sp-alert-warn mt-2">{order.reason}</p>}

      {(status === 'signed_unsent' || status === 'registered') && (
        <p className="sp-field-hint mt-2">
          Payment unsent. No network fee charged. Recheck this signed transaction before resuming.
        </p>
      )}
      {(status === 'pending' || status === 'reconciling') && (
        <p className="sp-field-hint mt-2">
          Payment may have reached the ledger. Check the original attempt before taking further action.
        </p>
      )}
      {status === 'failed' && (
        <p className="sp-field-hint mt-2">
          Review unchanged terms and a fresh fee before authorizing another attempt.
        </p>
      )}
      {candidate &&
        ['awaiting_wallet', 'pending', 'reconciling', 'signed_unsent', 'registered'].includes(status) && (
          <p className="sp-field-hint mt-1">
            Estimated network fee <span className="sp-mono">{formatXlm(candidate.feeStroops)} XLM</span>
          </p>
        )}

      {attempts.map((attempt) => {
        const matched = txHash === attempt.txHash && (status === 'paid' || status === 'ready')
        return (
          <div key={attempt.txHash} className="attempt-entry">
            {txHash !== attempt.txHash && (
              <p className="sp-field-hint mt-2">
                Earlier transaction <code className="sp-mono">{attempt.txHash}</code>
              </p>
            )}
            {attempt.imported && !attempt.rpcChecked ? (
              <p className="sp-field-hint mt-2">Imported fee and account changes remain unconfirmed.</p>
            ) : matched || attempt.stage === 'failed' ? (
              <Applied order={order} attempt={attempt} />
            ) : null}
          </div>
        )
      })}
    </section>
  )
}
