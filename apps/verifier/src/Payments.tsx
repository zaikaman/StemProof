import { useState } from 'react'
import { Fingerprint, IconExternalLink, IconInfo, StatusBadge } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'

export const stems = ['Drums', 'Bass', 'Keys'] as const

export function amount(stroops: string) {
  const s = stroops.padStart(8, '0')
  const fraction = s.slice(-7).replace(/0+$/, '')
  return s.slice(0, -7) + (fraction ? '.' + fraction : '') + ' XLM'
}

export function matchedTransfers(review: Review) {
  const { transfers, ledger, txHash } = review.report.context
  return transfers?.length === 3 && ledger != null && txHash === review.manifest?.edition.transactionHash
    ? transfers
    : undefined
}

export function Payments({ review, example = false }: { review: Review; example?: boolean }) {
  const { context: c } = review.report
  const { manifest } = review
  const network = c.networkId ?? manifest?.purchase.networkId
  const tx = c.txHash ?? manifest?.edition.transactionHash
  const checkout = manifest?.purchase.checkout
  const verified = Boolean(matchedTransfers(review))
  const [address, enter] = useState('')
  const [showNetwork, setShowNetwork] = useState(false)
  const index = c.transfers?.findIndex((t) => t.payee === address.trim()) ?? -1
  const transfer = c.transfers?.[index]

  const payouts = manifest && (
    <div className="overflow-x-auto mt-3">
      <table className="sp-table">
        <thead>
          <tr>
            <th>Part</th>
            <th>Payout destination</th>
            <th className="col-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {manifest.purchase.items.map((item, i) => {
            const transfer = c.transfers?.[i]
            return (
              <tr key={i}>
                <td>
                  <strong>{stems[i]}</strong>
                </td>
                <td>
                  <Fingerprint label={stems[i] + ' payee'} value={transfer?.payee ?? item.payee} />
                </td>
                <td className="numeric col-num">{amount(transfer?.stroops ?? item.price)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  return (
    <section className="payments-section">
      <div className="section-head">
        <h3>{verified ? 'Matched transfers' : 'Unverified payment claims'}</h3>
        <StatusBadge tone={verified ? 'pass' : 'unknown'}>
          {verified ? 'Stellar testnet' : 'Unverified'}
        </StatusBadge>
      </div>
      <p className="sp-field-hint payments-source">
        {verified
          ? 'Confirmed against the independent policy and validator set you loaded.'
          : 'These claims come from the producer-supplied file. Add the brief and independent review files to confirm them.'}
      </p>
      {example && payouts}
      {verified && (
        <div className="my-3">
          <label className="sp-field">
            Check my public payout address
            <input
              className="sp-input"
              value={address}
              autoComplete="off"
              spellCheck={false}
              placeholder="G…"
              maxLength={56}
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          <p className="sp-field-hint mt-2" role="status">
            {!address.trim()
              ? 'Use your public testnet account only. Never enter a wallet secret.'
              : transfer
                ? stems[index] +
                  ' · ' +
                  amount(transfer.stroops) +
                  ' transferred to this account on Stellar testnet.'
                : address.trim().length !== 56
                  ? 'Enter the full public account starting with G.'
                  : 'This address is absent from the verified transfers. Check the address and ask the producer about this delivery.'}
          </p>
        </div>
      )}
      <div>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          aria-expanded={showNetwork}
          onClick={() => setShowNetwork((v) => !v)}
        >
          <IconInfo size={13} />
          {showNetwork ? 'Hide network details' : 'Network and transaction details'}
        </button>
        {showNetwork && (
          <div className="sp-card mt-3">
            <dl className="values mt-0">
              <dt>Network ID</dt>
              <dd>{network ? <Fingerprint label="Network ID" value={network} /> : 'Unavailable'}</dd>
              <dt>Checkout contract</dt>
              <dd>{checkout ? <Fingerprint label="Checkout contract" value={checkout} /> : 'Unavailable'}</dd>
              <dt>Ledger</dt>
              <dd className="numeric">{c.ledger ?? 'Unavailable'}</dd>
              <dt>Purchased</dt>
              <dd>{date(c.purchasedAt)}</dd>
              <dt>Transaction</dt>
              <dd>{tx ? <Fingerprint label="Transaction ID" value={tx} /> : 'Unavailable'}</dd>
            </dl>
            {verified && (
              <>
                <p className="sp-field-hint mt-3">
                  Historical testnet evidence checked locally. Explorer links need an internet connection.
                </p>
                <div className="flex flex-wrap gap-2 mt-2">
                  <a
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href={'https://stellar.expert/explorer/testnet/tx/' + tx}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View transaction
                    <IconExternalLink size={12} />
                  </a>
                  <a
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href={'https://lab.stellar.org/r/testnet/contract/' + checkout}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View checkout contract
                    <IconExternalLink size={12} />
                  </a>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {!example && payouts}
    </section>
  )
}
