import {OrderSummary} from './OrderSummary'
import {
  listCollections,
  listFavorites,
  toggleFavorite,
  toggleStemInCollection,
  type StemCollection,
} from '../marketplace/favorites'
import { PreviewPermission, productionPackage, type ReviewLink } from '@stemproof/ui'
import type { createReviewLink } from './api'
import { ReportRecording } from './ReportRecording'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Fingerprint,
  formatUtcSeconds,
  IconCheck,
  IconDownload,
  IconExternalLink,
  IconFile,
  IconPlus,
  IconPlay,
  IconPause,
  IconShieldCheck,
  IconUpload,
  SleevePrint,
} from '@stemproof/ui'
import { testnetTxUrl } from '@stemproof/stellar'
import { analyzeAudio } from './audioAnalysis'
import { importRecording } from '../audio/arrange'
import { backupMix, restoreMix } from './arrangement'
import { formatXlm, totalStroops } from '../orders/money'
import { download } from './api'
import { editRights, previewUrl, type collect, type Listing, type Saved } from './arrangement'
import { seconds } from '../timeline/ArrangementLane'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function RecordingRow({
  row,
  price,
  count,
  audition,
  groups,
  children,
}: {
  row: Listing
  price: string
  count?: number
  groups?: ReactNode
  audition?: ReactNode
  children?: ReactNode
}) {
  const edits = editRights.filter(([bit]) => row.grant.allowedFlags & bit).map(([, label]) => label)
  return (
    <div className="ar-record">
      <div className="ar-cover" data-tone={parseInt(row.grant.source.slice(0, 2), 16) % 3}>
        <SleevePrint id={row.grant.source} />
        {audition}
      </div>
      <div className="ar-track">
        <strong>{row.title}</strong>
        <span>
          {row.artistName} · {row.channels === 2 ? 'Stereo' : 'Mono'} · {seconds(row.frames)} s
          {row.genre && ' · ' + row.genre}
          {row.bpm && ' · ' + row.bpm + ' BPM'}
          {row.musicalKey && ' · ' + row.musicalKey}
          {count !== undefined && ' · ' + count + (count === 1 ? ' clip' : ' clips')}
        </span>
      </div>
      <strong className="ar-price">{price === '0' ? 'Yours · 0 XLM' : formatXlm(price) + ' XLM'}</strong>
      {children}
      <details>
        <summary>License terms</summary>
        <div className="ar-agreement">
          <p>{row.agreement}</p>
          {groups}
          {audition && <ReportRecording id={row.id} multi />}
          <p>Permitted edits · {edits.join(', ') || 'None'}</p>
          <p>Ends before {formatUtcSeconds(row.grant.validUntil)}</p>
          <span>
            Payout wallet <Fingerprint label={row.title + ' payout wallet'} value={row.grant.payee} />
          </span>
        </div>
      </details>
    </div>
  )
}

export function Catalog({
  rows,
  reload,
  add,
  account,
  selected,
  loading,
}: {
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
  const [stereo, setStereo] = useState(false)
  const [genre, style] = useState('')
  const [key, tune] = useState('')
  const [bpm, tempo] = useState('')
  const [price, max] = useState('')
  const [rights, requireRights] = useState(0)
  const [saved, onlySaved] = useState(false)
  const [favorites, favorite] = useState<string[]>([])
  const [collections, setCollections] = useState<StemCollection[]>([])
  const [collection, filterCollection] = useState('')
  useEffect(() => {
    void Promise.all([listFavorites(), listCollections()])
      .then(([saved, groups]) => {
        favorite(saved.map((item) => item.stemId))
        setCollections(groups)
      })
      .catch(() => report('Could not load your saved recordings.'))
  }, [])
  const group = collections.find((item) => item.id === collection)
  const matches = rows
    .filter(
      (r) =>
        (!genre || r.genre?.toLowerCase().includes(genre.toLowerCase())) &&
        (!key || r.musicalKey?.toLowerCase().includes(key.toLowerCase())) &&
        (!bpm || (r.bpm && Math.abs(r.bpm - Number(bpm)) <= 5)) &&
        (!group || group.stemIds.includes(r.id)) &&
        (!saved || favorites.includes(r.id)) &&
        (!stereo || r.channels === 2) &&
        (!price || r.grant.payee === account || Number(r.grant.minPrice) <= Number(price) * 1e7) &&
        (rights & r.grant.allowedFlags) === rights,
    )
    .filter((r) => (r.title + ' ' + r.artistName).toLowerCase().includes(search.trim().toLowerCase()))
  useEffect(
    () => () => {
      player.current?.pause()
      player.current = null
    },
    [],
  )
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
    audio.onended = () => {
      if (player.current === audio) stop()
    }
    void audio.play().catch(() => {
      if (player.current !== audio) return
      stop()
      report('Could not play the preview for ' + row.title + '.')
    })
  }
  return (
    <>
      <div className="ar-search">
        <input
          type="search"
          className="sp-input"
          aria-label="Search recordings"
          placeholder="Search recordings or artists"
          value={search}
          onChange={(e) => {
            stop()
            setSearch(e.target.value)
          }}
        />
        <button
          className={secondary}
          onClick={() => {
            stop()
            reload()
          }}
        >
          Refresh catalog
        </button>
      </div>
      <details className="ar-filters">
        <summary>
          Filters · {matches.length} of {rows.length}
        </summary>
        <div className="ar-rights">
          <label>
            <input type="checkbox" checked={saved} onChange={() => onlySaved(!saved)} />
            Favorites
          </label>
          <label>
            <input type="checkbox" checked={stereo} onChange={() => setStereo(!stereo)} />
            Stereo
          </label>
          {collections.map((item) => (
            <label key={item.id}>
              <input
                type="checkbox"
                checked={item === group}
                onChange={() => filterCollection(item === group ? '' : item.id)}
              />
              {item.name}
            </label>
          ))}
          {editRights.map(([bit, label]) => (
            <label key={bit}>
              <input type="checkbox" checked={!!(rights & bit)} onChange={() => requireRights(rights ^ bit)} />
              {label}
            </label>
          ))}
        </div>
        <div className="ar-fields">
          <label>
            Genre
            <input className="sp-input" value={genre} onChange={(e) => style(e.target.value)} />
          </label>
          <label>
            Key
            <input className="sp-input" value={key} onChange={(e) => tune(e.target.value)} />
          </label>
          <label>
            BPM ±5
            <input
              className="sp-input"
              type="number"
              min={40}
              max={240}
              value={bpm}
              onChange={(e) => tempo(e.target.value)}
            />
          </label>
        </div>
        <label>
          Maximum XLM
          <input
            className="sp-input"
            min="0"
            step="any"
            type="number"
            value={price}
            onChange={(e) => max(e.target.value)}
          />
        </label>
      </details>
      {error && <p role="alert">{error}</p>}
      {selected.length >= 16 && <p>All 16 licenses are in use. Remove a recording to add another.</p>}
      {!loading && !matches.length && (
        <p>{rows.length ? 'No matches. Try another title or artist.' : 'No recordings to show.'}</p>
      )}
      {matches.map((row) => {
        const included = selected.some((s) => s.grant.source === row.grant.source)
        return (
          <RecordingRow
            key={row.id}
            groups={
              collections.length > 0 && (
                <div className="ar-import">
                  {collections.map((item) => (
                    <button
                      className={secondary}
                      key={item.id}
                      aria-pressed={item.stemIds.includes(row.id)}
                      onClick={async () => {
                        try {
                          const updated = await toggleStemInCollection(item.id, row.id)
                          setCollections((items) => items.map((c) => (c.id === updated.id ? updated : c)))
                        } catch {
                          report('Cannot update this collection.')
                        }
                      }}
                    >
                      {item.stemIds.includes(row.id) ? 'Remove from ' : 'Save to '}
                      {item.name}
                    </button>
                  ))}
                </div>
              )
            }
            row={row}
            price={row.grant.payee === account ? '0' : row.grant.minPrice}
            audition={
              <button
                aria-label={(playing === row.id ? 'Stop preview of ' : 'Play preview of ') + row.title}
                onClick={() => listen(row)}
              >
                {playing === row.id ? <IconPause /> : <IconPlay />}
              </button>
            }
          >
            <div className="ar-import">
              <button
                className={secondary}
                aria-pressed={favorites.includes(row.id)}
                aria-label={'Favorite ' + row.title}
                onClick={async () => {
                  try {
                    const added = await toggleFavorite(row.id)
                    favorite((items) => (added ? [...items, row.id] : items.filter((id) => id !== row.id)))
                  } catch {
                    report('Cannot save favorites in this browser.')
                  }
                }}
              >
                {favorites.includes(row.id) ? 'Saved' : 'Save'}
              </button>
              <button
                className={secondary}
                disabled={included || selected.length >= 16}
                onClick={() => {
                  stop()
                  add(row)
                }}
              >
                {included ? (
                  <>
                    <IconCheck size={14} />
                    In mix
                  </>
                ) : (
                  <>
                    <IconPlus size={14} />
                    Add preview
                  </>
                )}
              </button>
            </div>
          </RecordingRow>
        )
      })}
    </>
  )
}

export function PublishRecording({
  submit,
  action,
  original,
  required = 0,
}: {
  required?: number
  original?: File | undefined
  submit: (form: HTMLFormElement) => void
  action: ReactNode
}) {
  const [file, setFile] = useState<File>()
  const [tempo, setTempo] = useState('')
  const [key, setKey] = useState('')
  const [analysis, describe] = useState('')
  const source = original ?? file
  useEffect(() => {
    let current = true
    describe('')
    setTempo('')
    setKey('')
    if (source)
      void importRecording(source)
        .then((r) => {
          if (!current) return
          const samples = new Int16Array(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength / 2)
          const a = analyzeAudio(r.channels === 1 ? samples : samples.filter((_, i) => i % 2 === 0))
          if (a.bpm && a.bpm >= 40 && a.bpm <= 240) setTempo(String(Math.round(a.bpm)))
          if (a.musicalKey) setKey(a.musicalKey)
          describe(
            [
              r.channels === 1 ? 'Mono' : 'Stereo',
              seconds(r.frames) + ' s',
              a.bpm && Math.round(a.bpm) + ' BPM',
              a.musicalKey,
            ]
              .filter(Boolean)
              .join(' · '),
          )
        })
        .catch(() => {
          if (current) describe('Check the WAV format and length.')
        })
    return () => {
      current = false
    }
  }, [source])
  return (
    <form
      className="ar-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit(e.currentTarget)
      }}
    >
      {original ? (
        <strong>{original.name}</strong>
      ) : (
        <label className="ar-file ar-original">
          <IconUpload size={21} />
          <span>
            {file?.name || 'Choose original WAV'}
            <small>48 kHz · 16-bit mono or stereo · Up to 120 s</small>
          </span>
          <input
            name="wav"
            type="file"
            aria-label="Original WAV"
            accept=".wav"
            required
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </label>
      )}
      {analysis && <p className="sp-field-hint">Local estimate · {analysis}</p>}
      <div className="ar-fields">
        <label>
          Artist
          <input className="sp-input" name="artist" maxLength={120} required />
        </label>
        <label>
          Price in Testnet XLM
          <input className="sp-input" name="price" inputMode="decimal" required />
        </label>
        <label>
          End date (00:00 UTC)
          <input className="sp-input" type="date" name="end" required />
        </label>
      </div>
      <details className="ar-filters">
        <summary>Discovery details</summary>
        <div className="ar-fields">
          <label>
            Genre
            <input className="sp-input" name="genre" maxLength={40} placeholder="Unspecified" />
          </label>
          <label>
            BPM
            <input
              type="number"
              className="sp-input"
              name="bpm"
              min={40}
              max={240}
              value={tempo}
              onChange={(e) => setTempo(e.target.value)}
            />
          </label>
          <label>
            Key
            <input
              className="sp-input"
              name="key"
              maxLength={32}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
        </div>
      </details>
      <fieldset>
        <legend>Allowed edits</legend>
        {required > 3 && (
          <p className="sp-field-hint">
            Your arrangement uses{' '}
            {editRights
              .filter(([bit]) => bit & required)
              .map(([, name]) => name)
              .join(', ')}
            . Grant these edits only if you want to allow them for other buyers too.
          </p>
        )}
        <div className="ar-rights">
          {editRights.map(([bit, label]) => (
            <label key={bit}>
              <input type="checkbox" value={bit} name="rights" /> {label}
            </label>
          ))}
        </div>
      </fieldset>
      <label>
        Agreement for distribution and source handoff
        <textarea className="sp-textarea" name="agreement" required rows={3} maxLength={16384} />
      </label>
      <label className="ar-consent">
        <input type="checkbox" required /> I control this recording and authorize these rights.
      </label>
      {action}
    </form>
  )
}

export function Orders({
  orders,
  check,
  renew,
}: {
  renew?: (order: Saved) => void
  orders: Saved[]
  check: (order: Saved) => void
}) {
  return (
    <>
      {orders.map((s) => (
        <div className="ar-order" key={s.txHash}>
          <div className="ar-track">
            <strong>
              {s.brief.label} · {formatXlm(totalStroops(s.order.purchase.items.map((i) => i.price)))} XLM
            </strong>
            <span>
              {s.state === 'failed'
                ? 'Payment failed'
                : s.state === 'pending'
                  ? 'Check payment status'
                  : s.proof
                    ? 'Delivery ready'
                    : 'Payment confirmed · Evidence or delivery pending'}
            </span>
            <span>
              {s.artists?.join(', ') || s.ids.length + ' tracks'} · Ends{' '}
              {formatUtcSeconds(s.order.privateTerms[0]!.validUntil)}
            </span>
            <span>
              Edition {s.txHash.slice(0, 8)} · {new Date(s.created).toLocaleDateString()}
            </span>
          </div>
          {s.state==="settled"&&<OrderSummary entry={s}/>}
          <a className={secondary} href={testnetTxUrl(s.txHash)} target="_blank" rel="noreferrer">
            View transaction <IconExternalLink size={14} />
          </a>
          {s.state === 'settled' && renew && (
            <button className={secondary} onClick={() => renew(s)}>
              New campaign
            </button>
          )}
          {s.state !== 'failed' && (
            <button className={secondary} onClick={() => check(s)}>
              Resume delivery
            </button>
          )}
        </div>
      ))}
    </>
  )
}

export function MixRecovery({
  account,
  orders,
  refresh,
}: {
  account: string
  orders: Saved[]
  refresh: () => Promise<void>
}) {
  const [message, status] = useState('')
  const [busy, wait] = useState(false)
  return (
    <details className="ar-filters">
      <summary>Encrypted purchase recovery</summary>
      <form
        className="ar-form"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          const data = new FormData(form, (e.nativeEvent as SubmitEvent).submitter)
          const password = String(data.get('password'))
          const file = data.get('backup') as File
          const order = orders.find((o) => o.txHash === data.get('order'))
          wait(true)
          status('')
          try {
            if (order) {
              download('purchase-' + order.txHash.slice(0, 12) + '.sporder', await backupMix(order, password))
              status('Keep the recovery file and passphrase separately.')
            } else if (file.name) {
              await restoreMix(file, password, account)
              await refresh()
              status('Order restored. Resume delivery to check payment without paying again.')
            } else throw Error('Choose a recovery file or a purchase.')
            form.reset()
          } catch (e) {
            status(e instanceof Error ? e.message : 'Could not recover this purchase.')
          } finally {
            wait(false)
          }
        }}
      >
        <p>
          Use your paying wallet and passphrase on another device. Originals are retrieved during delivery. You
          still need access to the wallet.
        </p>
        <label>
          Passphrase
          <input
            className="sp-input"
            type="password"
            autoComplete="off"
            name="password"
            required
            minLength={8}
            placeholder="At least 8 characters"
          />
        </label>
        <label className={'ar-file ' + secondary}>
          Choose recovery file
          <input
            type="file"
            accept=".sporder"
            name="backup"
            onChange={(e) => status(e.target.files?.[0]?.name ?? '')}
          />
        </label>
        <button className={secondary} disabled={busy}>
          Restore purchase
        </button>
        {orders.map((o) => (
          <button className={secondary} key={o.txHash} name="order" value={o.txHash} disabled={busy}>
            Back up {o.brief.label} · {o.txHash.slice(0, 8)}
          </button>
        ))}
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  )
}

export type Delivery = Awaited<ReturnType<typeof collect>>

export function MixDownloads({
  files,
  label,
  link,
  publish,
  revoke,
}: {
  files: Delivery
  label: string
  link: ReviewLink | undefined
  publish: (input: Parameters<typeof createReviewLink>[1]) => void
  revoke: () => void
}) {
  const [previewAllowed,permit]=useState(false)
  const [consent, approve] = useState(false)
  const [hours, expire] = useState(72)
  const [copied, copy] = useState(false)
  const url = link ? location.origin + '/#review/' + link.token : ''
  const create = () => {
    if (!consent) return
    const decoder = new TextDecoder()
    const { orderId, orderDigest, txHash, recipeHex } = files
    publish({
      projectTitle: label.slice(0, 120),
      campaignLabel: label.slice(0, 240),
      previewAllowed,expiresInHours: hours,
      multitrack: true,
      versions: [
        {
          versionNumber: 1,
          label: 'Master · ' + files.edition,
          notes: 'Licensed stereo master',
          recipeHex,
          durationSeconds: files.frames / 48000,
          wav: new Blob([files.wav.slice()], { type: 'audio/wav' }),
        },
      ],
      delivery: {
        file: new File([files.backup.slice()], prefix + '.stpf'),
        orderId,
        orderDigest,
        txHash,
        deliveryIndex: 0,
        briefJson: decoder.decode(files.brief),
        reviewKitJson: JSON.stringify({
          policy: decoder.decode(files.policy),
          validators: decoder.decode(files.validators),
        }),
      },
    })
    approve(false)
    copy(false)
  }
  const prefix = label.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 75) + '-' + files.edition
  return (
    <>
      <p className="ar-confirm">
        <IconShieldCheck size={18} />
        Verified offline at ledger {files.ledger}
      </p>
      <div className="ar-handoff">
        <div className="ar-handoff-head">
          <SleevePrint id={files.orderDigest} />
          <div className="ar-track">
            <strong>Licensed client delivery</strong>{files.saved&&<OrderSummary entry={files.saved} ledger={files.ledger}/>}
            <span>
              {files.recordings} {files.recordings === 1 ? 'recording' : 'recordings'} ·{' '}
              {Number((files.frames / 48000).toFixed(2))} s · {files.edition}
            </span>
          </div>
        </div>
        <p className="sp-field-hint">The preview plays the listening WAV. Delivery restrictions also apply to preview export.</p>
        {link?<p>Decision export · {link.previewAllowed?'Receipt and approved preview':'Receipt only'}</p>:<PreviewPermission allowed={previewAllowed} set={permit}/>}
        {link ? (
          <>
            <label>
              Private link
              <input className="sp-input" readOnly value={url} onFocus={(e) => e.target.select()} />
            </label>
            <p>
              Expires {new Date(link.expiresAt).toLocaleString()}. Revoking access cannot recall downloaded files.
            </p>
            <div className="ar-import">
              <button
                className={secondary}
                onClick={async (e) => {
                  const field = e.currentTarget.closest('.ar-handoff')?.querySelector('input')
                  try {
                    await navigator.clipboard.writeText(url)
                    copy(true)
                  } catch {
                    field?.select()
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <button className={secondary} onClick={revoke}>
                Revoke link
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Anyone with this link can download the listening WAV, private evidence backup with original recordings, agreement
              terms and campaign brief. Send only to an authorized recipient.
            </p>
            <div className="ar-import">
              {[24, 72, 168].map((n) => (
                <button key={n} className={secondary} aria-pressed={hours === n} onClick={() => expire(n)}>
                  {n / 24} {n === 24 ? 'day' : 'days'}
                </button>
              ))}
            </div>
            <label className="ar-consent">
              <input type="checkbox" checked={consent} onChange={(e) => approve(e.target.checked)} />I authorize
              sharing the originals and private terms.
            </label>
            <button className="fc-btn fc-btn-primary" disabled={!consent} onClick={create}>
              Create licensed link
            </button>
          </>
        )}
      </div>
      <p>
        Use the listening WAV for playback and authorized distribution. Confirm the brief and trusted verification
        settings independently.
      </p>
      <div className="ar-files">
        <button
          onClick={() => {
            const file = productionPackage(prefix, files.wav, files.backup)
            download(file.name, file)
          }}
        >
          <IconDownload size={18} />
          <span>
            Private delivery ZIP<small>Listening WAV, backup and instructions. Contains original recordings. Authorized recipients only.</small>
          </span>
        </button>
        {(
          [
            ['master.wav', files.wav, 'Listening WAV'],
            ['master.stpf', files.backup, 'Private evidence backup · Contains original recordings and agreements. Authorized recipients only.'],
            ['brief.json', files.brief, 'Send the campaign brief separately'],
            ['policy.json', files.policy, 'Trusted verification settings'],
            ['validators.toml', files.validators, 'Validator list'],
          ] as const
        ).map(([file, data, label]) => (
          <button key={file} onClick={() => download(prefix + '-' + file, data)}>
            <IconFile size={18} />
            <span>
              {file}
              <small>{label}</small>
            </span>
            <IconDownload size={17} />
          </button>
        ))}
      </div>
    </>
  )
}
