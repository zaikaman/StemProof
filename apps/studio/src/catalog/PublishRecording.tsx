import { useEffect, useState, type ReactNode } from 'react'
import { liveQuery } from 'dexie'
import {
  Fingerprint,
  IconArrowLeft,
  IconCheck,
  IconPause,
  IconPlay,
  IconUpload,
  StatusBadge,
  Wave,
  formatAudioTime,
} from '@stemproof/ui'
import {
  TESTNET_USDC,
  TESTNET_XLM,
  decodeTreasury,
  encodeTreasury,
} from '@stemproof/stellar'
import { formats } from './audioConvert'
import { StartSignal } from '../StartSignal'
import { formatDb } from '../audio/levels'
import { parseAssetAmount, type AssetSymbol } from '../orders/money'
import { RecordingCover } from './RecordingCover'
import { editRights } from './arrangement'
import { seconds } from '../timeline/ArrangementLane'
import { isSameOriginBlobUrl, useRecordingPreparation } from './useRecordingPreparation'
import { PqKeyBadge } from './PqKeyStatus'
import { getActivePqKey } from './pqSigning'

function GrantUnlock({ owner }: { owner: string }) {
  const [id, setId] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const subscription = liveQuery(async () => (await getActivePqKey(owner))?.keyId).subscribe({
      next: setId,
      error: () => setFailed(true),
    })
    return () => subscription.unsubscribe()
  }, [owner])
  if (failed) return <p role="alert">Cannot read your signing keys. Check browser storage before publishing.</p>
  if (!id) return null
  return (
    <div className="pub-field" key={id}>
      <label htmlFor="grant-unlock">ML-DSA-44 passphrase</label>
      <input type="hidden" name="pqKeyId" value={id} />
      <input id="grant-unlock" className="sp-input" name="pqPassphrase" type="password"
        required minLength={8} autoComplete="off" aria-describedby="grant-unlock-hint" />
      <span className="sp-field-hint" id="grant-unlock-hint">
        Unlock key {id.slice(0, 8)} on this device. Your wallet will approve the checkout key binding and the recording grant.
      </span>
    </div>
  )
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
  const [assetSymbol, setAssetSymbol] = useState<AssetSymbol>('XLM')
  const [useTreasury, setUseTreasury] = useState(false)
  const [payeeContract, setPayeeContract] = useState('')
  const [payeeMuxId, setPayeeMuxId] = useState('')
  const [endDate, setEndDate] = useState('')
  const [genre, setGenre] = useState('')
  const [tempo, setTempo] = useState('')
  const [key, setKey] = useState('')
  const [selectedRights, setSelectedRights] = useState(0)
  const [agreement, setAgreement] = useState('')
  const [consent, setConsent] = useState(false)
  const source = original ?? file
  const {
    prepared,
    analysis,
    error,
    url,
    audioRef,
    playing,
    currentTime,
    durationSec,
    setPlaying,
    setCurrentTime,
    togglePlayback,
    clearPrepared,
  } = useRecordingPreparation(source, (detected) => {
    if (!detected) {
      setTempo('')
      setKey('')
      return
    }
    if (detected.bpm) setTempo(String(detected.bpm))
    if (detected.musicalKey) setKey(detected.musicalKey)
  })
  const ready = prepared?.file
  const previewSrc = isSameOriginBlobUrl(url) ? url : ''
  const starting = layout === 'page' && currentStage === 'audio' && !prepared && !original

  function goToStage(next: PublishStage) {
    if (next !== 'audio' && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause()
    }
    setStepError('')
    if (onStageChange) onStageChange(next)
    else setInternalStage(next)
  }

  function pickFile(next: File | undefined) {
    if (!next) return
    clearPrepared()
    setFile(next)
  }

  const displayTitle = (source?.name ?? '').replace(/\.(wav|flac|aiff|aif|mp3|ogg|opus|m4a|aac)$/i, '').trim()
  const totalSec = durationSec || (prepared ? seconds(prepared.frames) : 0)
  const progress = totalSec > 0 ? Math.max(0, Math.min(1, currentTime / totalSec)) : 0
  const agreementBytes = new TextEncoder().encode(agreement).length
  const requiredMissing = required > 3 ? required & ~(selectedRights | 3) : 0
  const trimmedPrice = price.trim()
  let priceError = ''
  if (!trimmedPrice) {
    priceError = `Enter a price greater than 0 ${assetSymbol}.`
  } else {
    try {
      if (parseAssetAmount(trimmedPrice, assetSymbol) <= 0n) priceError = `Enter a price greater than 0 ${assetSymbol}.`
    } catch (e) {
      priceError = e instanceof Error ? e.message : `Enter a valid ${assetSymbol} price.`
    }
  }
  const selectedAsset = assetSymbol === 'USDC' ? TESTNET_USDC : TESTNET_XLM
  let treasuryAddress = ''
  let treasuryError = ''
  if (useTreasury) {
    if (!payeeContract.trim() || !payeeMuxId.trim()) {
      treasuryError = 'Enter a treasury contract (C…) and unsigned 64-bit routing ID, or paste a W-address.'
    } else {
      try {
        treasuryAddress = encodeTreasury(payeeContract.trim(), payeeMuxId.trim())
      } catch (e) {
        treasuryError = e instanceof Error ? e.message : 'Enter a valid contract and routing ID.'
      }
    }
  }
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
    if (priceError) {
      setStepError(priceError)
      return
    }
    if (treasuryError) {
      setStepError(treasuryError)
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
                  className="pub-dropzone session-start"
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
                  <StartSignal scene="publish" />
                  <h2>{error ? 'Try another recording' : 'Drop a recording here'}</h2>
                  {source && <span className="pub-source-name" title={source.name}>{source.name}</span>}
                  {error ? (
                    <span role="alert" className="sp-alert sp-alert-fail">{error}</span>
                  ) : (
                    <p>WAV, FLAC, AIFF, MP3, OGG, Opus, M4A and AAC normalize to canonical 48 kHz PCM16, keeping mono or stereo.</p>
                  )}
                  <span className="fc-btn fc-btn-primary pub-drop-cta">
                    <IconUpload size={16} />
                    {source ? 'Change recording' : 'Choose recording'}
                  </span>
                  <small>Up to 120 seconds · Your audio stays on this device until you sign.</small>
                  <input
                    name="wav"
                    type="file"
                    aria-label={source ? 'Change recording' : 'Choose recording'}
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
                        ? prepared.channels === 1
                          ? 'Converted mono'
                          : 'Converted stereo'
                        : 'Original PCM'}
                  </StatusBadge>
                  {!original && (
                    <label className="fc-btn fc-btn-secondary fc-btn-sm pub-replace-btn">
                      <IconUpload size={14} />
                      Replace file
                      <input
                        name="wav"
                        type="file"
                        aria-label="Replace file"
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

              {previewSrc && (
                <audio
                  ref={audioRef}
                  className="pub-hidden-audio"
                  aria-label="Preview recording"
                  src={previewSrc}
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

          {original && error && (
            <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>
              {error}
            </p>
          )}
          {source && !prepared && !error && (
            <p role="status" className="pub-file-status">
              Checking recording…
            </p>
          )}

          {!starting && <div className="pub-stage-foot pub-stage-foot-solo">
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
          </div>}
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
              Price in Testnet {assetSymbol}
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
                  {assetSymbol}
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

          <div className="pub-settlement-controls" style={{ display: 'grid', gap: 12, borderTop: '1px solid var(--border-faint)', paddingTop: 14 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 520 }}>Settlement asset</span>
              <div className="fc-segmented" role="group" aria-label="Settlement asset">
                {(['XLM', 'USDC'] as const).map((symbol) => (
                  <button
                    key={symbol}
                    type="button"
                    aria-pressed={assetSymbol === symbol}
                    onClick={() => {
                      setStepError('')
                      setAssetSymbol(symbol)
                    }}
                  >
                    {symbol}
                  </button>
                ))}
              </div>
            </div>
            {assetSymbol === 'USDC' && (
              <p role="note" className="sp-alert sp-alert-warn" style={{ margin: 0 }}>
                USDC payouts cannot auto-create unfunded classic G-accounts. Fund recipients and add a USDC trustline first.
              </p>
            )}
            <label className="pub-consent" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={useTreasury}
                onChange={(e) => {
                  setStepError('')
                  setUseTreasury(e.target.checked)
                }}
              />
              Route payout to a Label / Publisher / PRO treasury (CAP-84 W-address)
            </label>
            {useTreasury && (
              <div className="pub-fields-3">
                <label className="pub-field">
                  Treasury contract (C…) or paste W…
                  <input
                    className="sp-input sp-mono"
                    name="payeeContractInput"
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="C… or W…"
                    value={payeeContract}
                    onChange={(e) => {
                      const raw = e.target.value.trim()
                      setStepError('')
                      if (raw.startsWith('W')) {
                        try {
                          const decoded = decodeTreasury(raw)
                          setPayeeContract(decoded.contract)
                          setPayeeMuxId(decoded.id)
                          return
                        } catch {
                          /* Keep raw value so inline validation explains the problem */
                        }
                      }
                      setPayeeContract(raw)
                    }}
                  />
                </label>
                <label className="pub-field">
                  Routing ID (u64)
                  <input
                    className="sp-input sp-mono"
                    name="payeeMuxIdInput"
                    inputMode="numeric"
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="70001"
                    value={payeeMuxId}
                    onChange={(e) => {
                      setStepError('')
                      setPayeeMuxId(e.target.value.trim())
                    }}
                  />
                </label>
                <div className="pub-field">
                  <span>Resolved W-address</span>
                  {treasuryAddress ? (
                    <Fingerprint label="Resolved W-address" value={treasuryAddress} />
                  ) : (
                    <span className="sp-field-hint" style={{ margin: 0, color: treasuryError ? 'var(--fail)' : undefined }}>
                      {treasuryError || 'Enter contract and routing ID'}
                    </span>
                  )}
                </div>
              </div>
            )}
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
          <input type="hidden" name="price" value={trimmedPrice} />
          <input type="hidden" name="assetSymbol" value={assetSymbol} />
          <input type="hidden" name="asset" value={selectedAsset.contractId} />
          <input type="hidden" name="payeeKind" value={useTreasury ? 'muxed_w' : 'classic_g'} />
          <input type="hidden" name="payeeAddress" value={useTreasury ? treasuryAddress : ''} />
          <input type="hidden" name="payeeMuxId" value={useTreasury ? payeeMuxId.trim() : ''} />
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

          {walletAccount && <GrantUnlock key={walletAccount} owner={walletAccount} />}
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
      className={starting ? 'pub-start' : layout === 'page' ? 'pub-workbench' : 'pub-modal-form'}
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
        <aside className={starting ? undefined : 'pub-preview-rail'} aria-label={starting ? 'Publishing account' : 'Listing preview'}>
          <section className={starting ? 'pub-account' : 'pub-preview-card'}>
            {prepared && (
              <>
                <div className="pub-preview-head">
                  <span>Marketplace preview</span>
                  <StatusBadge tone={prepared.clipping ? 'warn' : 'pass'}>
                    {prepared.clipping ? 'Check peak' : 'Ready'}
                  </StatusBadge>
                </div>
                <div className="pub-sleeve-stage">
                  <div className="pub-sleeve-press">
                    <RecordingCover stem={{ title: displayTitle || prepared.file.name, grant: { source: prepared.id } }} />
                  </div>
                </div>
                <div className="pub-listing-meta">
                  <div className="pub-listing-row">
                    <strong className="pub-listing-title">{displayTitle || 'Untitled recording'}</strong>
                    <span className="pub-listing-price">
                      {price.trim() ? `${price.trim()} ${assetSymbol}` : `— ${assetSymbol}`}
                    </span>
                  </div>
                  <div className="pub-listing-row">
                    <span className="pub-listing-artist">{artist.trim() || 'Artist credit'}</span>
                    <span className="pub-listing-duration">
                      {seconds(prepared.frames).toFixed(1)}s
                    </span>
                  </div>
                  <span className="pub-listing-specs">
                    {[
                      prepared.channels === 1 ? 'Mono' : 'Stereo',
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
              </>
            )}
            <div className="pub-preview-wallet">
              <span>{useTreasury ? 'Treasury payout' : 'Payout wallet'}</span>
              {useTreasury && treasuryAddress ? (
                <Fingerprint label="Treasury W-address" value={treasuryAddress} />
              ) : walletAccount ? (
                <Fingerprint label="Payout wallet" value={walletAccount} />
              ) : onConnectWallet ? (
                <button type="button" className="pub-chip-btn" aria-haspopup="dialog" onClick={onConnectWallet}>
                  Connect
                </button>
              ) : (
                <span>Not connected</span>
              )}
            </div>
            <div className="pub-preview-row">
              <span>PQ signing</span>
              <PqKeyBadge owner={walletAccount} compact />
            </div>
          </section>
        </aside>
      )}
    </form>
  )

  return formContent
}
