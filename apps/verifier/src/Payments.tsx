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

  return (
    <section className="payments-section">
      <div className="section-head">
        <h3>{verified ? 'Matched transfers' : 'Unverified payment claims'}</h3>
        <StatusBadge tone={verified ? 'pass' : 'unknown'}>
          {verified ? 'Certified on Stellar' : 'Unverified'}
        </StatusBadge>
      </div>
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
                    <td><strong>{stems[i]}</strong></td>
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
