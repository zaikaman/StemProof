import { useState } from 'react'
import { Fingerprint, StatusBadge } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'

export const stems = ['Drums', 'Bass', 'Keys'] as const

export function amount(stroops: string) {
  const s = stroops.padStart(8, '0')
  const fraction = s.slice(-7).replace(/0+$/, '')
  return s.slice(0, -7) + (fraction ? '.' + fraction : '') + ' XLM'
}

export function Payments({ review }: { review: Review }) {
  const { context: c } = review.report
  const { manifest } = review
  const network = c.networkId ?? manifest?.purchase.networkId
  const tx = c.txHash ?? manifest?.edition.transactionHash
  const verified = Boolean(c.transfers)
  const [address, enter] = useState('')
  const index = c.transfers?.findIndex((t) => t.payee === address.trim()) ?? -1
  const transfer = c.transfers?.[index]

  return (
    <section className="payments-section">
      <div className="section-head">
        <h3>{verified ? 'Matched transfers' : 'Unverified payment claims'}</h3>
        <StatusBadge tone={verified ? 'pass' : 'unknown'}>
          {verified ? 'Stellar testnet' : 'Unverified'}
        </StatusBadge>
      </div>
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
      <details>
        <summary>Network and transaction details</summary>
        <dl className="values">
          <dt>Network ID</dt>
          <dd>{network ? <Fingerprint label="Network ID" value={network} /> : 'Unavailable'}</dd>
          <dt>Ledger</dt>
          <dd className="numeric">{c.ledger ?? 'Unavailable'}</dd>
          <dt>Purchased</dt>
          <dd>{date(c.purchasedAt)}</dd>
          <dt>Transaction</dt>
          <dd>{tx ? <Fingerprint label="Transaction ID" value={tx} /> : 'Unavailable'}</dd>
        </dl>
      </details>
      {manifest && (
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
      )}
    </section>
  )
}
