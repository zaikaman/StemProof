import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Fingerprint, formatUtcSeconds, IconCheck, IconDownload, IconExternalLink, IconFile,
  IconPlus, IconPlay, IconPause, IconShieldCheck, IconUpload, SleevePrint,
} from '@stemproof/ui'
import { testnetTxUrl } from '@stemproof/stellar'
import { formatXlm } from '../orders/money'
import { download } from './api'
import { editRights, previewUrl, type collect, type Listing, type Saved } from './arrangement'
import { seconds } from '../timeline/ArrangementLane'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function RecordingRow({row, price, count, audition, children}: {
  row: Listing
  price: string
  count?: number
  audition?: ReactNode
  children?: ReactNode
}) {
  const edits = editRights.filter(([bit]) => row.grant.allowedFlags & bit).map(([,label]) => label)
  return <div className="ar-record">
    <div className="ar-cover" data-tone={parseInt(row.grant.source.slice(0, 2), 16) % 3}>
      <SleevePrint id={row.grant.source} />{audition}
    </div>
    <div className="ar-track">
      <strong>{row.title}</strong>
      <span>{row.artistName} · {row.channels===2?'Stereo':'Mono'} · {seconds(row.frames)} s
        {count !== undefined && ' · ' + count + (count === 1 ? ' clip' : ' clips')}
      </span>
    </div>
    <strong className="ar-price">{price === '0' ? 'Yours · 0 XLM' : formatXlm(price)+' XLM'}</strong>
    {children}
    <details>
      <summary>License terms</summary>
      <div className="ar-agreement">
        <p>{row.agreement}</p>
        <p>Permitted edits · {edits.join(', ') || 'None'}</p>
        <p>Ends before {formatUtcSeconds(row.grant.validUntil)}</p>
        <span>Payout wallet <Fingerprint label={row.title+' payout wallet'} value={row.grant.payee} /></span>
      </div>
    </details>
  </div>
}

export function Catalog({rows, reload, add, account, selected, loading}: {
  rows: Listing[]
  reload: () => void
  add: (row: Listing) => void
  account: string | undefined
  selected: Listing[]
  loading: boolean
}) {
  const [search, setSearch] = useState('')
  const player = useRef<HTMLAudioElement | null>(null)
  const [playing, play] = useState('')
  const [error, report] = useState('')
  const matches = rows.filter(r => (r.title+' '+r.artistName).toLowerCase().includes(search.trim().toLowerCase()))
  useEffect(() => () => {
    player.current?.pause()
    player.current = null
  }, [])
  function stop() {
    player.current?.pause()
    player.current = null
    play('')
    report('')
  }
  function listen(row: Listing) {
    stop()
    if (playing === row.id) return
    const audio = new Audio(previewUrl(row))
    player.current = audio
    play(row.id)
    audio.onended = () => { if (player.current === audio) stop() }
    void audio.play().catch(() => {
      if (player.current !== audio) return
      stop()
      report('Could not play the preview for ' + row.title + '.')
    })
  }
  return <>
    <div className="ar-search">
      <input type="search" className="sp-input" aria-label="Search recordings" placeholder="Search recordings or artists"
        value={search} onChange={e => { stop(); setSearch(e.target.value) }}/>
      <button className={secondary} onClick={() => { stop(); reload() }}>Refresh catalog</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {selected.length >= 16 && <p>All 16 licenses are in use. Remove a recording to add another.</p>}
    {!loading && !matches.length && <p>{rows.length ? 'No matches. Try another title or artist.' : 'No recordings to show.'}</p>}
    {matches.map(row => {
      const included = selected.some(s => s.grant.source === row.grant.source)
      return <RecordingRow key={row.id} row={row} price={row.grant.payee === account ? '0' : row.grant.minPrice}
        audition={<button aria-label={(playing === row.id ? 'Stop preview of ' : 'Play preview of ') + row.title}
          onClick={() => listen(row)}>{playing === row.id ? <IconPause/> : <IconPlay/>}</button>}>
        <button className={secondary} disabled={included || selected.length >= 16}
          onClick={() => { stop(); add(row) }}>{included ? <><IconCheck size={14}/>In mix</> : <><IconPlus size={14}/>Add preview</>}</button>
      </RecordingRow>
    })}
  </>
}

export function PublishRecording({submit, action}: {
  submit: (form: HTMLFormElement) => void
  action: ReactNode
}) {
  const [fileName, setFile] = useState('')
  return <form className="ar-form" onSubmit={e => { e.preventDefault(); submit(e.currentTarget) }}>
    <label className="ar-file ar-original">
      <IconUpload size={21}/>
      <span>{fileName || 'Choose original WAV'}<small>48 kHz · 16-bit mono or stereo · Up to 120 s</small></span>
      <input name="wav" type="file" aria-label="Original WAV" accept=".wav" required
        onChange={e => setFile(e.target.files?.[0]?.name ?? '')}/>
    </label>
    <div className="ar-fields">
      <label>Artist<input className="sp-input" name="artist" maxLength={120} required/></label>
      <label>Price in Testnet XLM<input className="sp-input" name="price" inputMode="decimal" required/></label>
      <label>End date (00:00 UTC)<input className="sp-input" type="date" name="end" required/></label>
    </div>
    <fieldset>
      <legend>Allowed edits</legend>
      <div className="ar-rights">{editRights.map(([bit,label]) =>
        <label key={bit}><input type="checkbox" value={bit} name="rights"/> {label}</label>)}</div>
    </fieldset>
    <label>Agreement for distribution and source handoff
      <textarea className="sp-textarea" name="agreement" required rows={3} maxLength={16384}/>
    </label>
    <label className="ar-consent"><input type="checkbox" required/> I control this recording and authorize these rights.</label>
    {action}
  </form>
}

export function Orders({orders, check}: {orders: Saved[]; check: (order: Saved) => void}) {
  return <>{orders.map(s => <div className="ar-order" key={s.txHash}>
    <div className="ar-track">
      <strong>{s.brief.label}</strong>
      <span>{s.state} · {new Date(s.created).toLocaleDateString()}</span>
    </div>
    <a className={secondary} href={testnetTxUrl(s.txHash)} target="_blank" rel="noreferrer">
      View transaction <IconExternalLink size={14}/>
    </a>
    {s.state !== 'failed' && <button className={secondary} onClick={() => check(s)}>Check and export</button>}
  </div>)}</>
}

export type Delivery = Awaited<ReturnType<typeof collect>>

export function MixDownloads({files}: {files: Delivery}) {
  return <>
    <p className="ar-confirm"><IconShieldCheck size={18}/>Verified offline at ledger {files.ledger}</p>
    <div className="ar-files">
      {([
        ['master.wav',files.wav,'Licensed stereo mix'],
        ['master.stpf',files.backup,'Private backup with original audio'],
        ['brief.json',files.brief,'Send the campaign brief separately'],
        ['policy.json',files.policy,'Trust policy'],
        ['validators.toml',files.validators,'Validator list'],
      ] as const).map(([file,data,label]) => <button key={file} onClick={() => download(file,data)}>
        <IconFile size={18}/><span>{file}<small>{label}</small></span><IconDownload size={17}/>
      </button>)}
    </div>
  </>
}
