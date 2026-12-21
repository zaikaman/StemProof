import './publish.css'
import '../workspace/library.css'
import { LicenseFace } from './LicenseFace'
import { RecordingCover } from './RecordingCover'
import { Receipt } from './LicenseScreen'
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
  IconArrowLeft,
  IconCheck,
  IconClock,
  IconDownload,
  IconExternalLink,
  IconFile,
  IconPlus,
  IconPlay,
  IconPause,
  IconShieldCheck,
  IconUpload,
  Pagination,
  SleevePrint,
  SoundField,
  StatusBadge,
  Wave,
  formatAudioTime,
  usePagination,
} from '@stemproof/ui'
import { testnetTxUrl } from '@stemproof/stellar'
import { formats, normalize } from './audioConvert'
import { formatDb, levels } from '../audio/levels'
import { analyzeAudio } from './audioAnalysis'
import { importRecording } from '../audio/arrange'
import { backupMix, restoreMix } from './arrangement'
import { recordDownload } from '../workspace/campaignStore'
import { formatXlm, totalStroops } from '../orders/money'
import { download, isPreviewOnly } from './api'
import { packName, editRights, previewUrl, type collect, type Listing, type Saved } from './arrangement'
import { seconds } from '../timeline/ArrangementLane'
import { licenseStatus } from '../workspace/store'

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
  const pack = packName(row)
  const edits = editRights.filter(([bit]) => row.grant.allowedFlags & bit).map(([, label]) => label)
  return (
    <div className="ar-record">
      <div className="ar-cover" data-tone={parseInt(row.grant.source.slice(0, 2), 16) % 3}>
        {row.seeded ? <RecordingCover stem={row} pack={pack} /> : <SleevePrint id={row.grant.source} />}
        {audition}
      </div>
      <div className="ar-track">
        <strong>{row.title}</strong>
        {row.seeded && <span>{[pack, pack ? row.tags?.[1] : row.tags?.[0], 'Project-controlled demo'].filter(Boolean).join(' · ')}</span>}
        <span>
          {row.artistName} · {row.channels === 2 ? 'Stereo' : 'Mono'} · {Number(seconds(row.frames).toFixed(2))} s
          {row.genre && ' · ' + row.genre}
          {row.bpm && ' · ' + row.bpm + ' BPM'}
          {row.musicalKey && ' · ' + row.musicalKey}
          {count !== undefined && ' · ' + count + (count === 1 ? ' clip' : ' clips')}
        </span>
      </div>
      <strong className="ar-price">{price === '0' ? 'Yours · 0 XLM' : formatXlm(price) + ' XLM'}</strong>
      {children}
      <details className="ar-terms-details">
        <summary>License terms</summary>
        <div className="ar-agreement">
          <div className="ar-terms-head">
            <span className="ar-terms-label">Agreement</span>
            <StatusBadge tone={edits.length === editRights.length ? 'pass' : edits.length ? 'info' : 'warn'}>
              {edits.length === editRights.length
                ? 'All edits allowed'
                : edits.length
                  ? `${edits.length} edits allowed`
                  : 'No edits allowed'}
            </StatusBadge>
          </div>
          <p className="ar-terms-copy">{row.agreement}</p>
          <div className="ar-terms-section">
            <span className="ar-terms-label">Permitted edits</span>
            <div className="ar-terms-chips">
              {edits.length ? (
                edits.map((label) => (
                  <span className="ar-terms-chip" key={label}>
                    <IconCheck size={11} />
                    {label}
                  </span>
                ))
              ) : (
                <span className="ar-terms-chip ar-terms-chip-muted">None</span>
              )}
            </div>
          </div>
          <div className="ar-terms-meta">
            <div className="ar-terms-cell">
              <span className="ar-terms-label">Ends before</span>
              <span className="ar-terms-value">
                <IconClock size={12} />
                {formatUtcSeconds(row.grant.validUntil)}
              </span>
            </div>
            <div className="ar-terms-cell">
              <span className="ar-terms-label">Payout wallet</span>
              <Fingerprint label={row.title + ' payout wallet'} value={row.grant.payee} />
            </div>
          </div>
          {(groups || audition) && (
            <div className="ar-terms-foot">
              {groups}
              {audition && <ReportRecording id={row.id} multi />}
            </div>
          )}
        </div>
      </details>
    </div>
  )
}

export function Catalog({
  rows,
  reload,
  add,
  start,
  account,
  selected,
  loading,
}: {
  rows: Listing[]
  reload: () => void
  add: (row: Listing) => void
  start?: ((row: Listing) => void) | undefined
  account: string | undefined
  selected: Listing[]
  loading: boolean
}) {
  const [pack, setPack] = useState('')
  const packs = new Map(rows.flatMap(row => {
    const name = packName(row)
    return name ? [[name, row] as const] : []
  }))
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
        (!pack || packName(r) === pack) &&
        (!genre || r.genre?.toLowerCase().includes(genre.toLowerCase())) &&
        (!key || r.musicalKey?.toLowerCase().includes(key.toLowerCase())) &&
        (!bpm || (r.bpm && Math.abs(r.bpm - Number(bpm)) <= 5)) &&
        (!group || group.stemIds.includes(r.id)) &&
        (!saved || favorites.includes(r.id)) &&
        (!stereo || r.channels === 2) &&
        (!price || r.grant.payee === account || Number(r.grant.minPrice) <= Number(price) * 1e7) &&
        (rights & r.grant.allowedFlags) === rights,
    )
    .filter((r) => [r.title, r.artistName, r.genre, r.musicalKey, ...(r.tags ?? [])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const catalogPage = usePagination(matches, {
    defaultPageSize: 8,
    resetKey: [pack, search, stereo, genre, key, bpm, price, rights, saved, collection].join('|'),
  })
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
  useEffect(() => {
    if (playing && !catalogPage.items.some(row => row.id === playing)) stop()
  }, [playing, catalogPage.items])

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
          placeholder="Search titles, artists or sounds"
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
      {(packs.size > 0 || pack) && (
        <select className="sp-input" aria-label="Musical pack" value={pack}
          onChange={event => { stop(); setPack(event.target.value) }}>
          <option value="">All recordings</option>
          {[...packs].sort(([a],[b]) => a.localeCompare(b)).map(([name, row]) =>
            <option key={name} value={name}>{name} · {row.genre} · {row.bpm} BPM</option>
          )}
        </select>
      )}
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
      {catalogPage.items.map((row) => {
        const unavailable = isPreviewOnly(row)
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
                disabled={loading || unavailable || included || selected.length >= 16}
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
                    {unavailable ? 'Preview only' : start ? 'Add to project' : 'Add preview'}
                  </>
                )}
              </button>
              {start && !unavailable && <button className={secondary} disabled={loading} onClick={() => {
                stop()
                start(row)
              }}>New project</button>}
            </div>
          </RecordingRow>
        )
      })}
      <Pagination
        compact
        page={catalogPage.page}
        pageSize={catalogPage.pageSize}
        totalItems={catalogPage.totalItems}
        onPageChange={(next) => {
          stop()
          catalogPage.setPage(next)
        }}
        pageSizeOptions={[8, 16, 32]}
        onPageSizeChange={(next) => {
          stop()
          catalogPage.setPageSize(next)
        }}
        label="Catalog recordings pagination"
        itemLabel={['recording', 'recordings']}
      />
    </>
  )
}

async function prepareRecording(file: File) {
  try {
    return { file, recording: await importRecording(file), converted: false }
  } catch {
    const normalized = await normalize(file)
    const wav = new File([normalized.wavBytes], file.name.replace(/\.[^.]+$/, '.wav'), { type: 'audio/wav' })
    return { file: wav, recording: await importRecording(wav), converted: normalized.converted }
  }
}

const rightDescriptions: Record<number, string> = {
  4: 'Shorten start or end',
  8: 'Shift clip position',
  16: 'Volume and fade ramps',
  32: 'Silence track in mix',
  64: 'Allow 6 s recuts',
  256: 'Loop or stack clips',
  512: 'Stereo L/R balance',
}

const allRightsMask = editRights.reduce((mask, [bit]) => mask | bit, 0)

const standardAgreement =
  'Licensed for the selected campaign brief and authorized client delivery. Includes private evidence backup and original source handoff for verification only. No redistribution outside the campaign window.'

function utcDatePlusDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

function dbToPercent(db: number): number {
  if (!Number.isFinite(db)) return 0
  return Math.max(2, Math.min(100, ((db + 60) / 60) * 100))
}

type PreparedAudio = {
  file: File
  id: string
  channels: number
  frames: number
  monoPcm: Int16Array
  converted: boolean
  peakDb: number
  rmsDb: number
  clipping: boolean
  bpm: number | null
  musicalKey: string | null
  camelot: string | null
}

export type PublishStage = 'audio' | 'details' | 'terms'

const publishStageOrder: Array<{ id: PublishStage; label: string }> = [
  { id: 'audio', label: 'Audio' },
  { id: 'details', label: 'Details' },
  { id: 'terms', label: 'Rights & terms' },
]

export function PublishRecording({
  submit,
  action,
  original,
  required = 0,
  layout = 'modal',
  walletAccount,
  onConnectWallet,
  stage,
  onStageChange,
}: {
  required?: number
  original?: File | undefined
  submit: (form: HTMLFormElement, file: File) => void
  action: ReactNode
  layout?: 'page' | 'modal'
  walletAccount?: string | undefined
  onConnectWallet?: () => void
  stage?: PublishStage
  onStageChange?: (next: PublishStage) => void
}) {
  const [internalStage, setInternalStage] = useState<PublishStage>('audio')
  const currentStage = stage ?? internalStage
  const [stepError, setStepError] = useState('')
  const [file, setFile] = useState<File>()
  const [dragging, setDragging] = useState(false)
  const [artist, setArtist] = useState('')
  const [price, setPrice] = useState('')
  const [endDate, setEndDate] = useState('')
  const [genre, setGenre] = useState('')
  const [tempo, setTempo] = useState('')
  const [key, setKey] = useState('')
  const [selectedRights, setSelectedRights] = useState(0)
  const [agreement, setAgreement] = useState('')
  const [consent, setConsent] = useState(false)
  const [prepared, setPrepared] = useState<PreparedAudio>()
  const [analysis, describe] = useState('')
  const [error, fail] = useState('')
  const [url, listen] = useState('')
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [durationSec, setDurationSec] = useState(0)
  const source = original ?? file
  const ready = prepared?.file

  function goToStage(next: PublishStage) {
    if (next !== 'audio' && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause()
    }
    setStepError('')
    if (onStageChange) onStageChange(next)
    else setInternalStage(next)
  }

  useEffect(() => {
    let current = true
    setPrepared(undefined)
    fail('')
    listen('')
    setPlaying(false)
    setCurrentTime(0)
    setDurationSec(0)
    let previewUrl = ''
    describe('')
    setTempo('')
    setKey('')
    if (source)
      void prepareRecording(source)
        .then(({ file: readyFile, recording: r, converted }) => {
          if (!current) return
          const samples = new Int16Array(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength / 2)
          const monoPcm =
            r.channels === 1
              ? samples
              : samples.filter((_, i) => i % 2 === 0)
          const a = analyzeAudio(monoPcm)
          if (a.bpm && a.bpm >= 40 && a.bpm <= 240) setTempo(String(Math.round(a.bpm)))
          if (a.musicalKey) setKey(a.musicalKey)
          const { peakDb, rmsDb, clipping } = levels(samples)
          previewUrl = URL.createObjectURL(readyFile)
          listen(previewUrl)
          setDurationSec(seconds(r.frames))
          setPrepared({
            file: readyFile,
            id: r.id,
            channels: r.channels,
            frames: r.frames,
            monoPcm,
            converted,
            peakDb,
            rmsDb,
            clipping,
            bpm: a.bpm && a.bpm >= 40 && a.bpm <= 240 ? Math.round(a.bpm) : null,
            musicalKey: a.musicalKey,
            camelot: a.camelot,
          })
          describe(
            [
              converted ? 'Converted to mono PCM16' : 'Original PCM preserved',
              r.channels === 1 ? 'Mono' : 'Stereo',
              seconds(r.frames).toFixed(2) + ' s',
              'Peak ' + formatDb(peakDb) + ' dBFS',
              'RMS ' + formatDb(rmsDb) + ' dBFS',
              clipping && 'Clipping risk',
              a.bpm && Math.round(a.bpm) + ' BPM',
              a.musicalKey,
            ]
              .filter(Boolean)
              .join(' · '),
          )
        })
        .catch((e) => {
          if (current) fail(e instanceof Error ? e.message : 'Check the audio format and length.')
        })
    return () => {
      current = false
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [source])

  function togglePlayback() {
    const el = audioRef.current
    if (!el || !url) return
    if (el.paused) {
      void el.play().catch(() => setPlaying(false))
    } else {
      el.pause()
    }
  }

  function pickFile(next: File | undefined) {
    if (!next) return
    setPrepared(undefined)
    setFile(next)
  }

  const displayTitle = (source?.name ?? '').replace(/\.(wav|flac|aiff|aif|mp3|ogg)$/i, '').trim()
  const totalSec = durationSec || (prepared ? seconds(prepared.frames) : 0)
  const progress = totalSec > 0 ? Math.max(0, Math.min(1, currentTime / totalSec)) : 0
  const agreementBytes = new TextEncoder().encode(agreement).length
  const requiredMissing = required > 3 ? required & ~(selectedRights | 3) : 0
  const hasPrice = Boolean(price.trim() && Number(price) > 0)
  const hasWindow = Boolean(endDate && Date.parse(endDate + 'T00:00:00Z') > Date.now())
  const hasIdentity = Boolean(artist.trim())
  const hasWallet = walletAccount !== undefined || layout === 'modal'
  const selectedRightCount = editRights.filter(([bit]) => Boolean(selectedRights & bit)).length
  const discoveryHint = [genre.trim(), tempo && tempo + ' BPM', key.trim()].filter(Boolean).join(' · ') || 'Optional'
  const modalStepIndex = publishStageOrder.findIndex((s) => s.id === currentStage)

  function advanceToTerms() {
    if (!hasIdentity) {
      setStepError('Enter an artist or credit name.')
      return
    }
    if (!hasPrice) {
      setStepError('Enter a price greater than 0 XLM.')
      return
    }
    if (!hasWindow) {
      setStepError('Choose a future end date (UTC).')
      return
    }
    goToStage('terms')
  }

  const desk = (
    <div className="pub-desk">
      {layout === 'modal' && (
        <ol className="license-path pub-path pub-modal-path" aria-label="Publishing progress">
          {publishStageOrder.map((step, index) => (
            <li key={step.id} aria-current={index === modalStepIndex ? 'step' : undefined}>
              {index < modalStepIndex ? (
                <button type="button" className="pub-path-btn" onClick={() => goToStage(step.id)}>
                  <IconCheck size={14} />
                  {step.label}
                </button>
              ) : (
                step.label
              )}
            </li>
          ))}
        </ol>
      )}

      {currentStage === 'audio' && (
        <>
          {!prepared ? (
            <>
              {original ? (
                <div className="pub-mastering">
                  <div className="pub-mastering-head">
                    <div className="pub-mastering-title">
                      <strong>{original.name}</strong>
                      <span className="pub-mastering-spec">Using original recording from Studio mix</span>
                    </div>
                  </div>
                </div>
              ) : (
                <label
                  className="pub-dropzone"
                  data-drag={dragging ? 'true' : undefined}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragging(false)
                    pickFile(e.dataTransfer.files?.[0])
                  }}
                >
                  <div className="pub-cassette-stage" aria-hidden="true">
                    <SoundField scene="requests" />
                  </div>
                  <h2 className="pub-drop-title">{source ? source.name : 'Drop a recording here'}</h2>
                  <p className="pub-drop-specs">
                    48 kHz PCM16 WAV keeps stereo. FLAC, AIFF, MP3 or OGG converts to mono · Up to 120 s
                  </p>
                  <span className="fc-btn fc-btn-primary pub-drop-cta">
                    <IconUpload size={16} />
                    {source ? 'Change recording' : 'Choose recording'}
                  </span>
                  <input
                    name="wav"
                    type="file"
                    aria-label="Choose audio"
                    accept={formats}
                    required
                    onChange={(e) => pickFile(e.target.files?.[0])}
                  />
                </label>
              )}
            </>
          ) : (
            <section className="pub-mastering" aria-label="Mastering deck">
              <div className="pub-mastering-head">
                <div className="pub-mastering-title">
                  <strong>{source?.name || prepared.file.name}</strong>
                  <span className="pub-mastering-spec">
                    {prepared.channels === 1 ? 'Mono' : 'Stereo'} · 48 kHz PCM16 · {seconds(prepared.frames).toFixed(2)} s
                  </span>
                </div>
                <div className="pub-mastering-actions">
                  <StatusBadge tone={prepared.clipping ? 'warn' : 'pass'}>
                    {prepared.clipping
                      ? 'Check peak'
                      : prepared.converted
                        ? 'Converted mono'
                        : 'Original PCM'}
                  </StatusBadge>
                  {!original && (
                    <label className="fc-btn fc-btn-secondary fc-btn-sm pub-replace-btn">
                      <IconUpload size={14} />
                      Replace file
                      <input
                        name="wav"
                        type="file"
                        aria-label="Choose audio"
                        accept={formats}
                        required={false}
                        onChange={(e) => pickFile(e.target.files?.[0])}
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="pub-wave-transport">
                <button
                  type="button"
                  className="pub-play-btn"
                  aria-label={playing ? 'Pause preview' : 'Play preview'}
                  onClick={togglePlayback}
                >
                  {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
                </button>
                <div className="pub-wave-track">
                  <Wave pcm={prepared.monoPcm} count={140} played={progress} />
                  <input
                    type="range"
                    className="pub-wave-scrub"
                    aria-label="Seek preview"
                    min={0}
                    max={totalSec || 1}
                    step={0.05}
                    value={currentTime}
                    onChange={(e) => {
                      const next = Number(e.target.value)
                      setCurrentTime(next)
                      if (audioRef.current) audioRef.current.currentTime = next
                    }}
                  />
                </div>
                <span className="pub-wave-time">
                  {formatAudioTime(currentTime)} / {formatAudioTime(totalSec)}
                </span>
              </div>

              {url && (
                <audio
                  ref={audioRef}
                  className="pub-hidden-audio"
                  aria-label="Preview recording"
                  src={url}
                  preload="metadata"
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => {
                    setPlaying(false)
                    setCurrentTime(0)
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                />
              )}

              <div className="pub-telemetry">
                <div className="pub-meter-card">
                  <div className="pub-meter-top">
                    <span>Peak level</span>
                    <strong>{formatDb(prepared.peakDb)} dBFS</strong>
                  </div>
                  <div
                    className="pub-meter-bar"
                    data-clip={prepared.clipping || prepared.peakDb >= -0.1 ? 'true' : undefined}
                    data-hot={!prepared.clipping && prepared.peakDb >= -3 ? 'true' : undefined}
                    aria-hidden="true"
                  >
                    <span style={{ width: dbToPercent(prepared.peakDb) + '%' }} />
                  </div>
                </div>
                <div className="pub-meter-card">
                  <div className="pub-meter-top">
                    <span>RMS loudness</span>
                    <strong>{formatDb(prepared.rmsDb)} dBFS</strong>
                  </div>
                  <div className="pub-meter-bar" aria-hidden="true">
                    <span style={{ width: dbToPercent(prepared.rmsDb) + '%' }} />
                  </div>
                </div>
                {(prepared.bpm || prepared.musicalKey) && (
                  <div className="pub-meter-card">
                    <div className="pub-meter-top">
                      <span>Tempo / key</span>
                      <strong>
                        {[prepared.bpm && prepared.bpm + ' BPM', prepared.camelot || prepared.musicalKey]
                          .filter(Boolean)
                          .join(' · ')}
                      </strong>
                    </div>
                    <span className="pub-mastering-spec">
                      {prepared.musicalKey || 'No tonal center detected'}
                    </span>
                  </div>
                )}
              </div>

              {analysis && (
                <p aria-label="Recording levels" className="pub-levels-summary">
                  Local estimate · {analysis}
                </p>
              )}
            </section>
          )}

          {error && (
            <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>
              {error}
            </p>
          )}
          {source && !prepared && !error && (
            <p role="status" className="pub-file-status">
              Checking recording…
            </p>
          )}

          <div className="pub-stage-foot pub-stage-foot-solo">
            <span className="sp-field-hint" style={{ margin: 0 }}>
              Your audio stays on this device until you sign.
            </span>
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={!prepared}
              onClick={() => goToStage('details')}
            >
              Continue to details
            </button>
          </div>
        </>
      )}

      {currentStage === 'details' && (
        <div className="pub-section-card">
          <div className="pub-section-head">
            <h2>Release details &amp; pricing</h2>
            <span>Filename becomes the catalog title</span>
          </div>

          <div className="pub-fields-3">
            <label className="pub-field">
              Artist
              <input
                className="sp-input"
                name="artist"
                maxLength={120}
                required
                placeholder="Your artist or credit name"
                value={artist}
                onChange={(e) => {
                  setStepError('')
                  setArtist(e.target.value)
                }}
              />
            </label>
            <label className="pub-field">
              Price in Testnet XLM
              <span className="pub-price-wrap">
                <input
                  className="sp-input"
                  name="price"
                  inputMode="decimal"
                  required
                  placeholder="0.00"
                  value={price}
                  onChange={(e) => {
                    setStepError('')
                    setPrice(e.target.value)
                  }}
                />
                <span className="pub-unit" aria-hidden="true">
                  XLM
                </span>
              </span>
            </label>
            <label className="pub-field">
              End date (00:00 UTC)
              <input
                className="sp-input"
                type="date"
                name="end"
                required
                value={endDate}
                onChange={(e) => {
                  setStepError('')
                  setEndDate(e.target.value)
                }}
              />
              <span className="pub-quick-dates">
                <button
                  type="button"
                  className="pub-chip-btn"
                  onClick={() => {
                    setStepError('')
                    setEndDate(utcDatePlusDays(90))
                  }}
                >
                  +90d
                </button>
                <button
                  type="button"
                  className="pub-chip-btn"
                  onClick={() => {
                    setStepError('')
                    setEndDate(utcDatePlusDays(365))
                  }}
                >
                  +1 yr
                </button>
              </span>
            </label>
          </div>

          <details className="pub-discovery">
            <summary>
              <span>Discovery details</span>
              <span className="pub-discovery-hint">{discoveryHint}</span>
            </summary>
            <div className="pub-discovery-body pub-fields-3">
              <label className="pub-field">
                Genre
                <input
                  className="sp-input"
                  name="genre"
                  maxLength={40}
                  placeholder="Unspecified"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                />
              </label>
              <label className="pub-field">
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
              <label className="pub-field">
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

          {stepError && (
            <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>
              {stepError}
            </p>
          )}

          <div className="pub-stage-foot">
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => goToStage('audio')}
            >
              <IconArrowLeft size={15} />
              Back to audio
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              onClick={advanceToTerms}
            >
              Continue to rights &amp; terms
            </button>
          </div>
        </div>
      )}

      {currentStage === 'terms' && (
        <div className="pub-section-card">
          <input type="hidden" name="artist" value={artist} />
          <input type="hidden" name="price" value={price} />
          <input type="hidden" name="end" value={endDate} />
          <input type="hidden" name="genre" value={genre} />
          <input type="hidden" name="bpm" value={tempo} />
          <input type="hidden" name="key" value={key} />

          <fieldset className="pub-rights-set pub-rights-set-flush">
            <div className="pub-rights-head">
              <legend>Allowed edits</legend>
              <div className="pub-rights-tools">
                <button
                  type="button"
                  className="pub-chip-btn"
                  onClick={() => setSelectedRights(allRightsMask)}
                >
                  Allow all
                </button>
                <button
                  type="button"
                  className="pub-chip-btn"
                  onClick={() => setSelectedRights(0)}
                >
                  Clear
                </button>
              </div>
            </div>
            {required > 3 && (
              <p className="sp-field-hint" style={{ margin: 0 }}>
                Your arrangement uses{' '}
                {editRights
                  .filter(([bit]) => bit & required)
                  .map(([, name]) => name)
                  .join(', ')}
                . Grant these edits only if you want to allow them for other buyers too.
              </p>
            )}
            {requiredMissing > 0 && (
              <p className="sp-field-hint" style={{ margin: 0, color: 'var(--unknown)' }}>
                Select the highlighted edits to cover your current Studio mix.
              </p>
            )}
            <div className="pub-rights-grid">
              {editRights.map(([bit, label]) => (
                <label className="pub-right-tile" key={bit}>
                  <input
                    type="checkbox"
                    value={bit}
                    name="rights"
                    data-required={required & bit ? 'true' : undefined}
                    checked={Boolean(selectedRights & bit)}
                    onChange={() => setSelectedRights((prev) => prev ^ bit)}
                  />
                  <span>
                    <strong>{label}</strong>
                    <small>{rightDescriptions[bit] ?? 'Edit permission'}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="pub-agreement-block">
            <div className="pub-agreement-head">
              <label htmlFor="pub-agreement-input">Agreement for distribution and source handoff</label>
              <div className="pub-agreement-tools">
                <button
                  type="button"
                  className="pub-chip-btn"
                  onClick={() => {
                    if (!agreement.trim()) setAgreement(standardAgreement)
                  }}
                >
                  Insert standard terms
                </button>
                <span className="pub-byte-count">{agreementBytes} / 16,384 B</span>
              </div>
            </div>
            <textarea
              id="pub-agreement-input"
              className="sp-textarea"
              name="agreement"
              required
              rows={4}
              maxLength={16384}
              placeholder="Describe how buyers may distribute the mix and handle the verified source handoff."
              value={agreement}
              onChange={(e) => setAgreement(e.target.value)}
            />
          </div>

          <label className="pub-consent">
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            I control this recording and authorize these rights.
          </label>

          <div className="pub-stage-foot">
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => goToStage('details')}
            >
              <IconArrowLeft size={15} />
              Back to details
            </button>
            <div className="pub-submit-end">
              <span className="sp-field-hint" style={{ margin: 0 }}>
                {hasWallet
                  ? 'Signs a public Stellar Testnet grant.'
                  : 'Connect a wallet to sign and list.'}
              </span>
              {action}
            </div>
          </div>
        </div>
      )}
    </div>
  )

  const formContent = (
    <form
      className={layout === 'page' ? 'pub-workbench' : 'pub-modal-form'}
      onSubmit={(e) => {
        e.preventDefault()
        if (currentStage === 'audio') {
          if (prepared) goToStage('details')
          return
        }
        if (currentStage === 'details') {
          advanceToTerms()
          return
        }
        if (ready) submit(e.currentTarget, ready)
      }}
    >
      {desk}
      {layout === 'page' && (
        <aside className="pub-preview-rail" aria-label="Listing preview">
          <section className="pub-preview-card">
            <div className="pub-preview-head">
              <span>Marketplace preview</span>
              {prepared && (
                <StatusBadge tone={prepared.clipping ? 'warn' : 'pass'}>
                  {prepared.clipping ? 'Check peak' : 'Ready'}
                </StatusBadge>
              )}
            </div>
            <div className="pub-sleeve-stage">
              <div className="pub-sleeve-press" data-loaded={prepared ? 'true' : undefined}>
                {prepared ? (
                  <RecordingCover
                    stem={{ title: displayTitle || prepared.file.name, grant: { source: prepared.id } }}
                  />
                ) : (
                  <div className="pub-sleeve-placeholder">
                    Drop a recording to press its sleeve artwork
                  </div>
                )}
              </div>
            </div>
            <div className="pub-listing-meta">
              <div className="pub-listing-row">
                <strong className="pub-listing-title">{displayTitle || 'Untitled recording'}</strong>
                <span className="pub-listing-price">{price.trim() ? price.trim() + ' XLM' : '— XLM'}</span>
              </div>
              <div className="pub-listing-row">
                <span className="pub-listing-artist">{artist.trim() || 'Artist credit'}</span>
                <span className="pub-listing-duration">
                  {prepared ? seconds(prepared.frames).toFixed(1) + 's' : '0.0s'}
                </span>
              </div>
              <span className="pub-listing-specs">
                {[
                  prepared ? (prepared.channels === 1 ? 'Mono' : 'Stereo') : '48 kHz PCM16',
                  genre.trim() || null,
                  tempo && tempo + ' BPM',
                  key.trim() || null,
                  endDate && 'Ends ' + endDate,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <div className="pub-preview-row">
              <span>Allowed edits</span>
              <span className="sp-mono">
                {selectedRightCount === 0
                  ? 'Standard only'
                  : selectedRightCount === 1
                    ? '1 edit'
                    : `${selectedRightCount} edits`}
              </span>
            </div>
            <div className="pub-preview-wallet">
              <span>Payout wallet</span>
              {walletAccount ? (
                <Fingerprint label="Payout wallet" value={walletAccount} />
              ) : onConnectWallet ? (
                <button type="button" className="pub-chip-btn" onClick={onConnectWallet}>
                  Connect
                </button>
              ) : (
                <span>Not connected</span>
              )}
            </div>
          </section>
        </aside>
      )}
    </form>
  )

  return formContent
}

function formatCredits(artists: string[] | undefined, titles: string[] | undefined, count: number): string {
  if (titles?.length) {
    return titles
      .map((title, i) => [title, artists?.[i]].filter(Boolean).join(' · '))
      .join(', ')
  }
  if (!artists?.length) return count === 1 ? '1 recording' : count + ' recordings'
  const counts = new Map<string, number>()
  for (const name of artists) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ')
}

function orderWindow(s: Saved): { from: number; until: number } | undefined {
  const terms = s.order.privateTerms
  if (!terms.length) return undefined
  const from = Math.max(...terms.map((t) => Number(t.validFrom)))
  const until = Math.min(...terms.map((t) => Number(t.validUntil)))
  if (!Number.isFinite(from) || !Number.isFinite(until)) return undefined
  return { from, until }
}

function orderStatus(s: Saved): { tone: 'pass' | 'warn' | 'fail'; label: string } {
  if (s.state === 'failed') return { tone: 'fail', label: 'Payment failed' }
  if (s.state === 'pending') return { tone: 'warn', label: 'Check payment status' }
  if (s.proof) return { tone: 'pass', label: 'Delivery ready' }
  return { tone: 'warn', label: 'Payment confirmed · Evidence or delivery pending' }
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
      {orders.map((s) => {
        const status = orderStatus(s)
        const window = orderWindow(s)
        const windowStatus = s.state === 'settled' && window ? licenseStatus(window.from, window.until) : undefined
        const total = totalStroops(s.order.purchase.items.map((i) => i.price))
        const paidItems = s.order.purchase.items.filter((i) => BigInt(i.price) > 0n)
        return (
          <article className="ar-order lib-order" data-status={status.tone} key={s.txHash}>
            <div className="lib-order-main">
              <div className="lib-sleeve" aria-hidden="true">
                <SleevePrint id={s.editionDigest ?? s.digest ?? s.txHash} />
              </div>
              <div className="lib-order-info">
                <div className="lib-order-top">
                  <strong className="lib-order-title">{s.brief.label}</strong>
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  {windowStatus && <StatusBadge tone={windowStatus.tone}>{windowStatus.label}</StatusBadge>}
                </div>
                <span className="lib-order-credits">{formatCredits(s.artists, s.titles, s.ids.length)}</span>
                {paidItems.length > 1 && (
                  <div className="lib-split" aria-hidden="true">
                    {paidItems.map((i) => (
                      <span key={i.slot} data-slot={i.slot % 3} style={{ flexGrow: Number(i.price) }} />
                    ))}
                  </div>
                )}
                <div className="lib-order-meta">
                  <span className="lib-meta-edition">Edition {s.txHash.slice(0, 8)}</span>
                  <span className="lib-meta-item">{new Date(s.created).toLocaleDateString()}</span>
                  {window && (
                    <span className="lib-meta-item">
                      <IconClock size={12} />
                      Ends {formatUtcSeconds(window.until)}
                    </span>
                  )}
                </div>
              </div>
              <div className="lib-order-side">
                <div className="lib-order-price">
                  <span className="lib-order-amount">
                    {formatXlm(total)}
                    <span>XLM</span>
                  </span>
                  {((s.artists && s.artists.length > 0) || (s.titles && s.titles.length > 0)) && (
                    <span className="lib-order-tracks">
                      {s.ids.length === 1 ? '1 recording' : s.ids.length + ' recordings'}
                    </span>
                  )}
                </div>
                <div className="lib-order-actions">
                  <a className={secondary} href={testnetTxUrl(s.txHash)} target="_blank" rel="noreferrer">
                    View transaction <IconExternalLink size={13} />
                  </a>
                  {s.state === 'settled' && renew && (
                    <button className={secondary} onClick={() => renew(s)}>
                      New campaign
                    </button>
                  )}
                  {s.state !== 'failed' && (
                    <button className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => check(s)}>
                      Resume delivery
                    </button>
                  )}
                </div>
              </div>
            </div>
            {s.state === 'settled' && (
              <div className="lib-order-evidence">
                <OrderSummary entry={s} />
              </div>
            )}
          </article>
        )
      })}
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
  const recoveryPage = usePagination(orders, {
    defaultPageSize: 8,
    resetKey: account,
  })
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
        {recoveryPage.items.map((o) => (
          <button className={secondary} key={o.txHash} name="order" value={o.txHash} disabled={busy}>
            Back up {o.brief.label} · {o.txHash.slice(0, 8)}
          </button>
        ))}
        <Pagination
          compact
          page={recoveryPage.page}
          pageSize={recoveryPage.pageSize}
          totalItems={recoveryPage.totalItems}
          onPageChange={recoveryPage.setPage}
          label="Purchase backups pagination"
          itemLabel={['purchase', 'purchases']}
        />
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  )
}

export type Delivery = Awaited<ReturnType<typeof collect>>

export function MixDownloads({
  reference,
  files,
  label,
  link,
  publish,
  revoke,
}: {
  reference?: React.ReactNode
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
  const fileButton = (name: string, data: Uint8Array, hint: string) => (
    <button onClick={() => { download(prefix + '-' + name, data); recordDownload(files.txHash, name) }}>
      <IconFile size={18} />
      <span>{name}<small>{hint}</small></span>
      <IconDownload size={17} />
    </button>
  )
  const prefix = label.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 75) + '-' + files.edition
  return (
    <div className="fc-console license-sheet studio-license">
      <div className="license-delivery">
        <LicenseFace campaign={label} client="Licensed master" frames={files.frames} recordings={files.recordings} />
        <p className="ar-confirm"><IconShieldCheck size={18} />Verified offline at ledger {files.ledger}</p>
        <h2>Download your mix</h2>
        <div className="ar-files">
          <button className="delivery-zip"
            onClick={() => {
              const file = productionPackage(prefix, files.wav, files.backup)
              download(file.name, file)
              recordDownload(files.txHash, 'Private delivery ZIP')
            }}
          >
            <IconDownload size={18} />
            <span>
              Private delivery ZIP<small>Listening WAV, backup and instructions. Contains original recordings. Authorized recipients only.</small>
            </span>
          </button>
          <h3>Individual files</h3>
          {fileButton('master.wav', files.wav, 'Listening WAV')}
          {fileButton('master.stpf', files.backup, 'Private evidence backup with original recordings and agreements. Authorized recipients only.')}
          <h3>Offline verification</h3>
          <p>Send the brief separately. Confirm the policy and validators with a trusted source.</p>
          {fileButton('brief.json', files.brief, 'Campaign brief')}
          {fileButton('policy.json', files.policy, 'Trusted verification settings')}
          {fileButton('validators.toml', files.validators, 'Validator list')}
        </div>
        {reference}
      </div>
      <div className="delivery-receipt">
        {files.saved && <>
          <Receipt order={files.saved} />
          <OrderSummary entry={files.saved} ledger={files.ledger} />
        </>}
        <details className="delivery-share">
          <summary>Share a private client link</summary>
          <div className="ar-handoff">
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
        </details>
      </div>
    </div>
  )
}
