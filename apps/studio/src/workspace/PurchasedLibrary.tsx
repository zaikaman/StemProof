import '../arrangement.css'
import { OrderSummary } from '../catalog/OrderSummary'
import { liveQuery } from 'dexie'
import { history, type Saved } from '../catalog/arrangement'
import { Orders } from '../catalog/MixLicense'
import { useEffect, useState } from 'react'
import { IconWallet, IconDownload, IconExternalLink, SoundField, StatusBadge, StudioHeading, testnetTxUrl } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { LicenseFace } from '../catalog/LicenseFace'
import { RecoveryGuide, useWallet } from '../wallet/WalletContext'
import { parts } from '../catalog/api'
import type { Journal } from '../catalog/payment'
import { recutEligibility } from '../recut/eligibility'
import { RecoveryDialog } from './RecoveryDialog'
import { licenseStatus } from './store'

type Props = {
  backups: boolean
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

const groups = ['Licensed', 'Processing', 'Unsuccessful'] as const

function isSettled(order: Saved | Journal) {
  return 'state' in order ? order.state === 'settled' : order.attempt?.stage === 'confirmed'
}

function group(order: Saved | Journal): typeof groups[number] {
  if (isSettled(order)) return order.proof ? 'Licensed' : 'Processing'
  const failed = 'state' in order ? order.state === 'failed' : order.expired || order.attempt?.stage === 'failed'
  return failed ? 'Unsuccessful' : 'Processing'
}

export function PurchasedLibrary({ backups, account, orders, remote, onExport, onLicense, onOrdersChanged, busy }: Props) {
  const { setPickerOpen } = useWallet()
  const [query, search] = useState('')
  const [mixes, setMixes] = useState<Saved[]>([])
  useEffect(() => {
    if (!account) return
    const subscription = liveQuery(() => history(account)).subscribe({
      next: setMixes, error: () => fail('Could not open multitrack orders.'),
    })
    return () => subscription.unsubscribe()
  }, [account])
  const [now, tick] = useState(Date.now)
  const [error, fail] = useState('')
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const term = query.trim().toLowerCase()
  const local = orders.filter(j => j.account === account)
  const multi = mixes.filter(m => m.account === account)
  const count = local.filter(isSettled).length + multi.filter(isSettled).length
  const hasOrders = local.length + multi.length > 0
  const matches = local.filter(j => !term || [
    j.brief.label, j.clientName, j.campaignName, j.txHash, ...j.stems.flatMap(s => [s.title, s.artistName]),
  ].some(value => value?.toLowerCase().includes(term)))
  const found = multi.filter(m => !term || [m.brief.label, m.txHash, ...(m.artists ?? [])]
    .some(value => value.toLowerCase().includes(term)))
  const visible = matches.filter(isSettled).length + found.filter(isSettled).length
  const localHashes = new Set([...local, ...multi].map(order => order.txHash))
  const elsewhere = remote.filter(r => !localHashes.has(r.tx_hash))
  const tools = account && <div className="library-recovery-tools" key={account}>
      <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio?mode=arrange&orders">Multitrack orders &amp; recovery</a>
      {local.length > 0 && <RecoveryDialog account={account} mode="export" disabled={opening || busy} />}
      <RecoveryDialog account={account} mode="import" disabled={opening || busy} onImported={() => onOrdersChanged?.()} />
    </div>
  if (backups) return <>
    <StudioHeading title="Backups and recovery" actions={<a className="fc-btn fc-btn-secondary" href="#library">Back to library</a>}>
      <p>Keep the paying wallet, recovery file and passphrase accessible. No StemProof file restores a wallet key.</p>
    </StudioHeading>
    <section className="fc-band sg-form recovery-files">
      <h2>Wallet access</h2>
      <p>Only the paying wallet can sign and unlock protected recordings. Disconnecting keeps the Testnet key in this browser. Replacing the key or clearing site data permanently loses that session. An external wallet can reconnect on another device.</p>
      <h2>Restore a purchase</h2>
      <p><strong>.stemproof</strong> · Quick mix orders, private terms and briefs for one wallet.</p>
      <p><strong>.sporder</strong> · One multitrack order. Recheck the payment after importing. Both formats need their passphrase and the original wallet for delivery.</p>
      {tools || <button className="fc-btn fc-btn-secondary" onClick={() => setPickerOpen(true)}>Connect paying wallet</button>}
      <h2>Restore a mix</h2>
      <p><strong>.spmix</strong> · One arrangement with private recordings and catalog previews. Save each version separately. Client fields, review links, licenses and project history stay separate.</p>
      <a href="#studio?mode=arrange&projects">Open multitrack project files</a>
      <h2>Verify without the wallet</h2>
      <p><strong>.stpf</strong> · Private evidence for the matching WAV. Keep both files together.</p>
      <p><strong>.spteam</strong> · Review policy and validators. Confirm them independently and supply the intended campaign’s <strong>brief.json</strong>.</p>
      <a href="#verify">Open verifier</a>
    </section>
  </>
  return <>
    <StudioHeading title="Purchased library" actions={tools}>
      <p>{account ? 'Keep an independent recovery file for your purchases.' : 'Track license dates and download your masters.'}</p>
    </StudioHeading>
    <div className="fc-band sg-row"><a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library?recovery">Backups and recovery</a><RecoveryGuide /></div>
    {error && <p role="alert">{error}</p>}
    {!hasOrders && !elsewhere.length && <section className="sp-card studio-start">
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
    {hasOrders && <div className="sg-row library-tools">
      <input type="search" className="sp-input" placeholder="Search campaign, client, recording or artist"
        aria-label="Search licenses" value={query} onChange={e => search(e.target.value)} />
      <span role="status" className="sp-field-hint">{term && visible + ' of '}{count} {count === 1 ? 'license' : 'licenses'}</span>
      {term && <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => search('')}>Clear search</button>}
    </div>}
    {term && !found.length && !matches.length && <p className="fc-band" role="status">No orders match your search.</p>}
    {groups.map(name => {
      const rows = found.filter(m => group(m) === name)
      const quick = matches.filter(j => group(j) === name)
      if (!rows.length && !quick.length) return null
      return <section key={name} aria-label={name}>
        <div className="fc-band sg-form library-group">
          <h2>{name}</h2>
          {name === 'Processing' && <p>Check pending payments before paying again. Confirmed payments count while evidence is collected.</p>}
          {name === 'Unsuccessful' && <p>No license was issued. Review the transaction and reopen your mix in Studio to start a new checkout.</p>}
        </div>
        {rows.length > 0 && <div className="sp-card sg-form pw-license">
          <h3>Multitrack orders</h3>
          <Orders orders={rows} check={row => { location.hash = '#studio?mode=arrange&orders=' + row.txHash }} />
        </div>}
        {quick.map(j => isSettled(j) ? renderLicense(j) : (
          <article key={j.txHash} className="sp-card sg-form pw-license">
            <h3>{j.brief.label}</h3>
            <p>{j.expired ? 'Payment expired' : j.attempt?.stage === 'failed' ? 'Payment failed' : 'Check payment status'}</p>
            <div className="sg-row">
              {name === 'Processing' && <button className="fc-btn fc-btn-secondary" disabled={opening || busy}
                onClick={() => onExport(j)}>Resume verification</button>}
              <a href={testnetTxUrl(j.txHash)} className="library-tx" target="_blank" rel="noreferrer">
                Testnet transaction <IconExternalLink size={14} />
              </a>
            </div>
          </article>
        ))}
      </section>
    })}
    {!!elsewhere.length && <section className="fc-band sg-form">
      <h2>Other purchases</h2>
      <p>Open the original browser to see private terms and export these orders.</p>
      {elsewhere.map(r => <a href={testnetTxUrl(r.tx_hash)} key={r.tx_hash}>Testnet ledger {r.ledger} · {r.tx_hash.slice(0, 12)}</a>)}
    </section>}
  </>

  function renderLicense(j: Journal) {
    const { start, end } = licenseWindow(j)
    const status = licenseStatus(start, end, now / 1000)
    const recut = recutEligibility(j.mix, j.order.privateTerms.map((terms, slot) => ({
      flags: terms.flags,
      frames: j.stems[slot]?.frames ?? 0,
      label: j.stems[slot]?.artistName ?? 'Track ' + (slot + 1),
    })))
    return <article className="sp-card sg-form pw-license" key={j.txHash}>
      <h3 className="sr-only">{j.brief.label}</h3>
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
      <OrderSummary entry={j}/>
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
  }
}
