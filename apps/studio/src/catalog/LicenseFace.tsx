import { SleevePrint } from '@stemproof/ui'
import { formatXlm } from '../orders/money'
import { duration } from '../timeline/units'
import './license.css'

export function LicenseFace({ campaign, client, frames, recuts }: {
  campaign: string
  client: string
  frames: number
  recuts: boolean
}) {
  return (
    <div className="license-face">
      <div className="license-press" aria-hidden="true">
        <SleevePrint id={client + ' / ' + campaign} />
      </div>
      <div>
        {client && <span>{client}</span>}
        <strong>{campaign || 'Campaign'}</strong>
        <span><span className="license-duration">{duration(frames)}</span> · {recuts ? '6s recuts allowed' : '6s recuts off'}</span>
      </div>
    </div>
  )
}

export function PayoutTotal({ amounts, total, label }: {
  amounts: { slot: number; priceStroops: string }[]
  total: bigint | undefined
  label: string
}) {
  return (
    <div className="license-sum">
      {total !== undefined && total > 0n && (
        <div className="license-split" aria-hidden="true">
          {amounts.filter(a => BigInt(a.priceStroops) > 0n).map(a => (
            <span key={a.slot} data-slot={a.slot} style={{ flexGrow: Number(a.priceStroops) }} />
          ))}
        </div>
      )}
      <div aria-live="polite">
        {label}
        <strong>{total === undefined ? 'Total unavailable' : formatXlm(total) + ' XLM'}</strong>
      </div>
    </div>
  )
}
