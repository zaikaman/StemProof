import { Fingerprint } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'

export const stems = ['Drums','Bass','Keys'] as const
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
  return <section>
    <h3>{c.transfers ? 'Matched transfers' : 'Unverified payment claims'}</h3>
    <dl className="values">
      <dt>Network ID</dt><dd>{network ? <Fingerprint label="Network ID" value={network}/> : 'Unavailable'}</dd>
      <dt>Ledger</dt><dd>{c.ledger ?? 'Unavailable'}</dd>
      <dt>Purchased</dt><dd>{date(c.purchasedAt)}</dd>
      <dt>Transaction</dt><dd>{tx ? <Fingerprint label="Transaction ID" value={tx}/> : 'Unavailable'}</dd>
      {manifest?.purchase.items.map((item, i) => {
        const transfer = c.transfers?.[i]
        return <div key={i} className="contents">
          <dt>{stems[i]}</dt><dd>{amount(transfer?.stroops ?? item.price)} · <Fingerprint
            label={stems[i] + ' payee'} value={transfer?.payee ?? item.payee}/></dd>
        </div>
      })}
    </dl>
  </section>
}
