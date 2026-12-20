import { liveQuery } from 'dexie'
import { history, type Saved } from '../catalog/arrangement'
import { Orders } from '../catalog/MixLicense'
import { useEffect, useState } from 'react'
import { IconWallet, IconDownload, IconExternalLink, SoundField, StatusBadge, StudioHeading, testnetTxUrl } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { LicenseFace } from '../catalog/LicenseFace'
import { useWallet } from '../wallet/WalletContext'
import { parts } from '../catalog/api'
import type { Journal } from '../catalog/payment'
import { recutEligibility } from '../recut/eligibility'
import { RecoveryDialog } from './RecoveryDialog'
import { licenseStatus } from './store'

type Props = {
  account: string | undefined
  orders: Journal[]
  remote: { tx_hash: string; ledger: number }[]
  onExport: (entry: Journal) => void
  onLicense: (entry: Journal) => Promise<void>
  onOrdersChanged?: () => void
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

export function PurchasedLibrary({ account, orders, remote, onExport, onLicense, onOrdersChanged, busy }: Props) {
  const { setPickerOpen } = useWallet()
  const [query, search] = useState('')
  const [mixes,setMixes]=useState<Saved[]>([])
  useEffect(()=>{
    if(!account)return
    const query=liveQuery(()=>history(account)).subscribe({next:setMixes,error:()=>fail('Could not open multitrack orders.')})
    return ()=>query.unsubscribe()
  },[account])
  const [now, tick] = useState(Date.now)
  const [error, fail] = useState('')
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const settled = orders.filter(j => j.account === account && j.attempt?.stage === 'confirmed')
  const term = query.trim().toLowerCase()
  const all=mixes.filter(m=>m.account===account)
  const found=all.filter(m=>[m.brief.label,m.txHash,...(m.artists??[])].some(s=>s.toLowerCase().includes(term)))
  const count=settled.length+all.length
  const matches = settled.filter(j => !term || [
    j.brief.label, j.clientName, j.campaignName, ...j.stems.flatMap(s => [s.title, s.artistName]),
  ].some(value => value?.toLowerCase().includes(term)))
  const elsewhere = remote.filter(r => !settled.some(j => j.txHash === r.tx_hash))
  return <>
    <StudioHeading title="Purchased library" actions={account && <div className="library-recovery-tools" key={account}>
      <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio?mode=arrange&orders">Multitrack orders &amp; recovery</a>
      {orders.some(j => j.account === account) && <RecoveryDialog account={account} mode="export" disabled={opening || busy} />}
      <RecoveryDialog account={account} mode="import" disabled={opening || busy} onImported={() => onOrdersChanged?.()} />
    </div>}>
      <p>{account ? 'Private orders stay in this browser. Export a recovery file before switching devices.' : 'Track license dates and download your masters.'}</p>
    </StudioHeading>
    {error && <p role="alert">{error}</p>}
    {!count && !elsewhere.length && <section className="sp-card studio-start">
      <SoundField scene="review" />
      <div className="sg-form">
        <h2>{account ? 'No settled licenses yet' : 'Find your licensed mixes'}</h2>
        <p>{account ? 'Choose recordings in Studio and license a mix. Your receipt and WAV will be available here.'
          : 'Use the wallet and browser you paid with. Your private license terms and WAV export stay in that browser.'}</p>
        <div className="sg-row">
          {!account && location.protocol !== 'file:' &&
            <button className="fc-btn fc-btn-primary" onClick={() => setPickerOpen(true)}><IconWallet />Choose wallet</button>}
          <a className={account ? 'fc-btn fc-btn-primary' : 'fc-btn fc-btn-secondary'} href="#studio">Open studio</a>
        </div>
      </div>
    </section>}
    {count > 0 && <div className="sg-row library-tools">
      <input type="search" className="sp-input" placeholder="Search campaign, client, recording or artist"
        aria-label="Search licenses" value={query} onChange={e => search(e.target.value)} />
      <span role="status" className="sp-field-hint">{matches.length+found.length} of {count} {count === 1 ? 'license' : 'licenses'}</span>
      {term && <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => search('')}>Clear search</button>}
    </div>}
    {found.length>0 && <section className="sp-card sg-form pw-license">
      <h2>Multitrack orders</h2>
      <Orders orders={found} check={row=>{location.hash='#studio?mode=arrange&orders='+row.txHash}}/>
    </section>}
    {matches.map(j => {
      const { start, end } = licenseWindow(j)
      const status = licenseStatus(start, end, now / 1000)
      const recut = recutEligibility(j.mix, j.order.privateTerms.map((terms, slot) => ({
        flags: terms.flags,
        frames: j.stems[slot]?.frames ?? 0,
        label: j.stems[slot]?.artistName ?? 'Track ' + (slot + 1),
      })))
      return <article className="sp-card sg-form pw-license" key={j.txHash}>
        <h2 className="sr-only">{j.brief.label}</h2>
        <LicenseFace campaign={j.campaignName ?? j.brief.label} client={j.clientName ?? ''}
          frames={j.mix.masterFrames} recuts={recut.allowed}
          recutNote={recut.allowed ? undefined : recut.blockers[0]} />
        <div className="sg-row pw-window">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          {(!j.proof || !j.masters) && <StatusBadge tone="info">Verification pending</StatusBadge>}
          <span className="library-period">
            <span>From {timestamp(start)}</span> <span>to {timestamp(end)} UTC</span>
          </span>
        </div>
        <ul className="sg-grid">{j.stems.map((s, i) => <li key={s.id}>
          <RecordingCover stem={s} />
          <div><strong>{s.title}</strong><p className="sp-field-hint">{parts[i]} · {s.artistName}</p></div>
        </li>)}</ul>
        <div className="sg-row">
          <button className="fc-btn fc-btn-primary" disabled={opening || busy} onClick={() => onExport(j)}>
            <IconDownload size={16} />{!j.proof || !j.masters ? 'Resume verification' : 'Re-export WAV'}
          </button>
          <button className="fc-btn fc-btn-secondary" disabled={opening || busy}
            onClick={() => {
              setOpening(true)
              fail('')
              void onLicense(j).catch(e => fail(e instanceof Error ? e.message : 'Could not open this mix.'))
                .finally(() => setOpening(false))
            }}>License again</button>
          <a href={testnetTxUrl(j.txHash)} className="library-tx" target="_blank" rel="noreferrer">
            Testnet transaction <IconExternalLink size={14} />
          </a>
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
