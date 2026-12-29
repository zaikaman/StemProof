import { useState } from 'react'
import { Fingerprint, IconExternalLink, IconInfo, StatusBadge } from '@stemproof/ui'
import type { Review, Transfer } from './types'
import { confidentialRows } from './report/model'
import { date } from './files'

export const stems = ['Drums', 'Bass', 'Keys'] as const

export function amount(stroops: string, symbol: string | null = 'XLM') {
  const s = stroops.padStart(8, '0')
  const fraction = s.slice(-7).replace(/0+$/, '')
  return s.slice(0, -7) + (fraction ? '.' + fraction : '') + ' ' + (symbol || 'XLM')
}

export function matchedTransfers(review: Review) {
  const { transfers, ledger, txHash } = review.report.context
  if (!review.manifest && transfers?.length === 3) return multitrackTransfers(review)
  return transfers?.length === 3 && ledger != null && txHash === review.manifest?.edition.transactionHash
    ? transfers
    : undefined
}

// The multitrack verifier returns settlement evidence without a private manifest.
// Settlement can pass even when the independent brief is for another campaign.
export function multitrackTransfers({ report, manifest }: Review) {
  const { transfers, ledger, txHash, backupUsed } = report.context
  if (manifest || (!backupUsed && report.schema !== 'stemproof/review/2') || !ledger || !txHash || !transfers?.length) return
  if (report.findings.some(f => f.check === 'settlement' && f.status === 'pass' && f.reason === 'TRANSFERS_MATCH'))
    return transfers
}

function payoutTotal(transfers: Transfer[], symbol: string | null = 'XLM') {
  return amount(String(transfers.reduce((total, t) => total + BigInt(t.stroops), 0n)), symbol)
}

function MultitrackPayouts({ transfers, assetSymbol }: { transfers: Transfer[]; assetSymbol?: string | null }) {
  const payees = [...new Set(transfers.map(t => t.payee))]
  const hasMuxed = transfers.some(t => t.payeeMuxId != null)
  return <div className="review-payouts">
    <div>
      <strong>{payoutTotal(transfers, assetSymbol)}</strong>
      <span>{transfers.length} {transfers.length === 1 ? 'transfer' : 'transfers'} · {payees.length} {payees.length === 1 ? (hasMuxed ? 'destination' : 'wallet') : (hasMuxed ? 'destinations' : 'wallets')}</span>
    </div>
    {payees.map((payee, i) => {
      const paid = transfers.filter(t => t.payee === payee)
      const muxIds = [...new Set(paid.map(t => t.payeeMuxId).filter((id): id is string => id != null))]
      return <div key={payee}>
        <div>
          <Fingerprint label={'Payout destination ' + (i+1)} value={payee}/>
          {muxIds.length > 0 && (
            <small className="sp-mono">Treasury routing ID {muxIds.join(', ')}</small>
          )}
        </div>
        <strong className="sp-mono">{payoutTotal(paid, assetSymbol)}</strong>
        {paid.length > 1 && <small>{paid.map(t => amount(t.stroops, assetSymbol)).join(' + ')}</small>}
      </div>
    })}
  </div>
}

export function Payments({ review, example = false }: { review: Review; example?: boolean }) {
  const { context: c } = review.report
  const { manifest } = review
  const assetSymbol = c.assetSymbol ?? 'XLM'
  const network = c.networkId ?? manifest?.purchase.networkId
  const tx = c.txHash ?? manifest?.edition.transactionHash
  const checkout = manifest?.purchase.checkout ?? review.verifiedCheckout
  const multi = multitrackTransfers(review)
  const verified = Boolean(multi || matchedTransfers(review))
  const [address, enter] = useState('')
  const [showNetwork, setShowNetwork] = useState(false)
  const index = c.transfers?.findIndex((t) => t.payee === address.trim()) ?? -1
  const transfer = c.transfers?.[index]

  const rows = manifest?.purchase.items ?? (example && multi?.length === 3
    ? multi.map(t => ({payee:t.payee, price:t.stroops})) : undefined)
  const payouts = rows && (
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
          {rows.map((item, i) => {
            const transfer = c.transfers?.[i]
            const muxId = transfer?.payeeMuxId ?? c.payeeMuxIds?.[i]
            return (
              <tr key={i}>
                <td>
                  <strong>{stems[i]}</strong>
                </td>
                <td>
                  <Fingerprint label={stems[i] + ' payee'} value={transfer?.payee ?? item.payee} />
                  {muxId != null && (
                    <span className="sp-field-hint sp-mono" style={{ display: 'block', marginTop: 2 }}>
                      Treasury routing ID {muxId}
                    </span>
                  )}
                </td>
                <td className="numeric col-num">{amount(transfer?.stroops ?? item.price, assetSymbol)}</td>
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
          {verified ? `Stellar testnet · ${assetSymbol}` : 'Unverified'}
        </StatusBadge>
      </div>
      <p className="sp-field-hint payments-source">
        {verified
          ? 'Confirmed against the supplied policy and validator set.'
          : 'These claims come from the delivery. Check the brief, policy and validators before relying on them.'}
      </p>
      {example && payouts}
      {multi && !rows && <MultitrackPayouts transfers={multi} assetSymbol={assetSymbol}/>}
      {verified && (
        <div className="my-3">
          <label className="sp-field">
            Check my public payout address
            <input
              className="sp-input"
              value={address}
              autoComplete="off"
              spellCheck={false}
              placeholder="G… or W…"
              maxLength={69}
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          <p className="sp-field-hint mt-2" role="status">
            {!address.trim()
              ? 'Use your public testnet account or W-address only. Never enter a wallet secret.'
              : transfer && multi
                ? payoutTotal(multi.filter(t => t.payee === address.trim()), assetSymbol) + (address.trim().startsWith('W') ? ' transferred to this destination on Stellar testnet.' : ' transferred to this account on Stellar testnet.')
              : transfer
                ? stems[index] +
                  ' · ' +
                  amount(transfer.stroops, assetSymbol) +
                  (address.trim().startsWith('W') ? ' transferred to this destination on Stellar testnet.' : ' transferred to this account on Stellar testnet.')
                : address.trim().length < 56
                  ? 'Enter the full public account starting with G or muxed contract starting with W.'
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
              <dt>Settlement asset</dt>
              <dd>{c.asset ? `${assetSymbol} (${c.asset})` : assetSymbol}</dd>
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
                  {checkout && <a
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href={'https://lab.stellar.org/r/testnet/contract/' + checkout}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View checkout contract
                    <IconExternalLink size={12} />
                  </a>}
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

export function ConfidentialPayment({ report }: {report: import('./report/model').ConfidentialReport}) {
  const [error,setError]=useState('')
  return <div className="conf-payment">
    <div role="status">
      <StatusBadge tone={report.status}>{report.status==='pass'?'Pass':report.status==='fail'?'Fail':'Unknown'}</StatusBadge>
      <strong>{report.reason}</strong>
    </div>
    <p>{report.status==='pass'?'The opening matches the signed transfer commitment. The PDF includes the amount.':
      report.status==='unknown'?'Attach the auditor view key to reveal the payout.':'The receipt or key does not match. Check the order and try again.'}</p>
    <dl>{confidentialRows(report).slice(1).map(([label,value])=>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={async()=>{
      try{
        const {confidentialPdf}=await import('./report/pdf')
        const url=URL.createObjectURL(new Blob([await confidentialPdf(report)],{type:'application/pdf'}))
        const a=document.createElement('a')
        a.href=url
        a.download='settlement-'+report.status+'.pdf'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(url),30000)
      } catch {setError('Could not create the settlement PDF.')}
    }}>Download settlement PDF</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
