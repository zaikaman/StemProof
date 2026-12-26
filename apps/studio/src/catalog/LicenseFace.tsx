import { SleevePrint } from '@stemproof/ui'
import { formatAssetWithSymbol, type AssetSymbol } from '../orders/money'
import { duration } from '../timeline/units'
import './license.css'

export function LicenseFace({ campaign, client, frames, recordings, recuts, recutNote }: {
  campaign: string
  client: string
  frames: number
  recordings?: number
  recuts?: boolean
  recutNote?: string | undefined
}) {
  return (
    <div className="license-face">
      <div className="license-press" aria-hidden="true">
        <SleevePrint id={client + ' / ' + campaign} />
      </div>
      <div>
        {client && <span>{client}</span>}
        <strong>{campaign || 'Campaign'}</strong>
        <span><span className="license-duration">{duration(frames)}</span> · {recordings !== undefined ? recordings + (recordings === 1 ? ' recording' : ' recordings') : recuts ? '6s recuts allowed' : '6s recuts off'}</span>
        {!recuts && recutNote && <span className="license-recut-note">{recutNote}</span>}
      </div>
    </div>
  )
}

export function PayoutTotal({ amounts, total, label, assetSymbol = 'XLM' }: {
  amounts: { slot: number; priceStroops: string }[]
  total: bigint | undefined
  label: string
  assetSymbol?: AssetSymbol
}) {
  return (
    <div className="license-sum">
      {total !== undefined && total > 0n && (
        <div className="license-split" aria-hidden="true">
          {amounts.filter(a => BigInt(a.priceStroops) > 0n).map(a => (
            <span key={a.slot} data-slot={a.slot % 3} style={{ flexGrow: Number(a.priceStroops) }} />
          ))}
        </div>
      )}
      <div aria-live="polite">
        {label}
        <strong>{total === undefined ? 'Total unavailable' : formatAssetWithSymbol(total, assetSymbol)}</strong>
      </div>
    </div>
  )
}
