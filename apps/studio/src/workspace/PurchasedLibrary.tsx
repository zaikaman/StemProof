import { useEffect, useState } from 'react'
import { Instrument, StatusBadge, StudioHeading, testnetTxUrl } from '@stemproof/ui'
import { parts } from '../catalog/api'
import type { Journal } from '../catalog/payment'
import { licenseStatus } from './store'

type Props = {
  navigation: React.ReactNode
  account: string | undefined
  orders: Journal[]
  remote: { tx_hash: string; ledger: number }[]
  onExport: (entry: Journal) => void
  onLicense: (entry: Journal) => Promise<void>
  busy: boolean
}

export function licenseWindow(entry: Journal) {
  const terms = entry.order.privateTerms
  return {
    start: Math.max(...terms.map(t => Number(t.validFrom))),
    end: Math.min(...terms.map(t => Number(t.validUntil))),
  }
}
const timestamp = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')

export function PurchasedLibrary({ navigation, account, orders, remote, onExport, onLicense, busy }: Props) {
  const [now, tick] = useState(Date.now)
  const [error, fail] = useState('')
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const settled = orders.filter(j => j.account === account && j.attempt?.stage === 'confirmed')
  const elsewhere = remote.filter(r => !settled.some(j => j.txHash === r.tx_hash))
  return <>
    <StudioHeading title="Purchased library" actions={navigation}>
      <p>{account ? 'Signed license windows for this wallet. All times in UTC.' : 'Connect the wallet you used at checkout to see your purchases.'}</p>
    </StudioHeading>
    {error && <p role="alert">{error}</p>}
    {!settled.length && !elsewhere.length && <section className="fc-band sg-form">
      <h2>{account ? 'No settled licenses yet' : 'Find your licensed mixes'}</h2>
      <p className="sp-field-hint">Open the browser you used to pay to access private terms and export a WAV.</p>
      <div><a className="fc-btn fc-btn-secondary" href="#studio">Open studio</a></div>
    </section>}
    {settled.map(j => {
      const { start, end } = licenseWindow(j)
      const status = licenseStatus(start, end, now / 1000)
      return <article className="fc-band sg-form pw-license" key={j.txHash}>
        <div className="sg-row md-heading">
          <h2>{j.brief.label}</h2>
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        </div>
        <div className="sg-row pw-window">
          <span>{timestamp(start)} to {timestamp(end)}</span>
          <a href={testnetTxUrl(j.txHash)} target="_blank" rel="noreferrer">Testnet transaction</a>
        </div>
        <ul className="sg-grid">{j.stems.map((s, i) => <li key={s.id}>
          <Instrument index={i} />
          <div><strong>{s.title}</strong><p className="sp-field-hint">{parts[i]} · {s.artistName}</p></div>
        </li>)}</ul>
        <div className="sg-row">
          <button className="fc-btn fc-btn-primary fc-btn-sm" disabled={opening || busy}
            onClick={() => {
              setOpening(true)
              fail('')
              void onLicense(j).catch(e => fail(e instanceof Error ? e.message : 'Could not open this mix.'))
                .finally(() => setOpening(false))
            }}>License again</button>
          <button className="fc-btn fc-btn-secondary fc-btn-sm" disabled={opening || busy} onClick={() => onExport(j)}>Re-export WAV</button>
        </div>
      </article>
    })}
    {!!elsewhere.length && <section className="fc-band sg-form">
      <h2>Other purchases</h2>
      <p>Open the original browser to see private terms and export these orders.</p>
      {elsewhere.map(r => <a href={testnetTxUrl(r.tx_hash)} key={r.tx_hash}>Testnet ledger {r.ledger} · {r.tx_hash.slice(0, 12)}</a>)}
    </section>}
  </>
}
