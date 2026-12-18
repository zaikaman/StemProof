import { useState, useEffect, useRef } from 'react'
import {
  Wave,
  IconUpload,
  IconArrowRight,
  SleevePrint,
  Fingerprint,
  StatusBadge,
} from '@stemproof/ui'
import { StrKey, type PayoutWallet } from '@stemproof/stellar'
import { standingGrantDigest, agreementDigest, verifyStandingGrant } from '@stemproof/generated/stemproof.js'
import { unhex } from './keys/keyfile'
import { formatXlm } from './orders/money'
import { formatDb } from './audio/levels'
import { formats, normalize } from './catalog/audioConvert'
import { analyzeAudio, type AudioAnalysis } from './catalog/audioAnalysis'
import {
  publisherOriginal,
  authorizeUnlist,
  getDashboard,
  type Listing,
  MUSICAL_KEYS,
  parts,
  labels,
  publish,
  TESTNET,
  utc,
  seconds,
  enc,
  hex,
  issue,
} from './catalog/api'
import {
  evaluatePublishDraft,
  type PublishBlocker,
  type PublishBlockerId,
} from './catalog/publishValidation'
import { useWallet } from './wallet/WalletContext'

const PUBLISH_GENRES = [
  'Electronic',
  'Lo-Fi',
  'Synthwave',
  'House',
  'Hip-Hop',
  'Ambient',
  'Acoustic',
  'Cinematic',
  'Pop',
  'Rock',
] as const

export function PublishStem({
  wallet,
  replaces,
}: {
  wallet: PayoutWallet | undefined
  replaces: string | null
}) {
  const { busy: walletBusy, connectSession, setPickerOpen } = useWallet()
  const [audio, setAudio] = useState<Awaited<ReturnType<typeof normalize>>>()
  const [src, url] = useState('')
  const [title, name] = useState(''),
    [artistName, artist] = useState('')
  const [genre, setGenre] = useState<string>('Electronic'),
    [bpm, setBpm] = useState(''),
    [musicalKey, setMusicalKey] = useState(''),
    [tagsInput, setTagsInput] = useState(''),
    [analysis, setAnalysis] = useState<AudioAnalysis>()
  const [price, cost] = useState('2'),
    [slot, choose] = useState(0),
    [allowedFlags, allow] = useState(127)
  const [start, from] = useState(() => utc(Date.now())),
    [end, until] = useState(() => utc(Date.now() + 365 * 86400000))
  const [agreement, edit] = useState(
    'The licensed recipient may use this recording in the named campaign during the selected dates. Only the selected permissions apply.',
  )
  const [touched, setTouched] = useState<Partial<Record<PublishBlockerId, boolean>>>({})
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [id, done] = useState('')
  const [publishStatus, progress] = useState('')
  const [converting, convert] = useState(false)
  const [terms, showTerms] = useState(false)

  const recordingHeading = useRef<HTMLHeadingElement>(null)
  const player = useRef<HTMLAudioElement>(null)
  const termsHeading = useRef<HTMLHeadingElement>(null)
  const dropZoneRef = useRef<HTMLLabelElement>(null)
  const recordingInputRef = useRef<HTMLInputElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const artistInputRef = useRef<HTMLInputElement>(null)
  const bpmInputRef = useRef<HTMLInputElement>(null)
  const tagsInputRef = useRef<HTMLInputElement>(null)
  const priceInputRef = useRef<HTMLInputElement>(null)
  const startInputRef = useRef<HTMLInputElement>(null)
  const endInputRef = useRef<HTMLInputElement>(null)
  const agreementInputRef = useRef<HTMLTextAreaElement>(null)
  const walletBtnRef = useRef<HTMLButtonElement>(null)

  function switchPanel(next: boolean) {
    player.current?.pause()
    showTerms(next)
    requestAnimationFrame(() => {
      const heading = next ? termsHeading : recordingHeading
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    })
  }

  function focusBlocker(blocker: PublishBlocker) {
    const wantsTerms = blocker.panel === 'terms'
    const applyFocus = () => {
      const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth'
      const target: HTMLElement | null =
        blocker.id === 'recording'
          ? recordingInputRef.current
          : blocker.id === 'title'
            ? titleInputRef.current
            : blocker.id === 'artist'
              ? artistInputRef.current
              : blocker.id === 'bpm'
                ? bpmInputRef.current
                : blocker.id === 'tags'
                  ? tagsInputRef.current
                  : blocker.id === 'price'
                    ? priceInputRef.current
                    : blocker.id === 'window'
                      ? (!start ? startInputRef.current : endInputRef.current)
                      : blocker.id === 'agreement'
                        ? agreementInputRef.current
                        : walletBtnRef.current
      const scrollTarget = blocker.id === 'recording' ? dropZoneRef.current : target
      scrollTarget?.scrollIntoView({ block: 'center', behavior })
      target?.focus({ preventScroll: true })
    }
    if (terms !== wantsTerms) {
      player.current?.pause()
      showTerms(wantsTerms)
      requestAnimationFrame(applyFocus)
      return
    }
    applyFocus()
  }

  const [previous, setPrevious] = useState<Listing>()
  useEffect(() => {
    if (!replaces || !wallet) return
    let closed = false
    async function restore(publisher: PayoutWallet) {
      const dashboard = await getDashboard(publisher.account)
      if (closed) return
      const stem = dashboard.listings.find(row => row.id === replaces)
      if (!stem) throw Error('This recording does not belong to the connected wallet.')
      const recording = await normalize((await publisherOriginal(stem, publisher)).file)
      if (closed) return
      setAudio(recording)
      setAnalysis(analyzeAudio(recording.pcm))
      name(stem.title)
      artist(stem.artistName)
      setGenre(stem.genre ?? 'Electronic')
      setBpm(stem.bpm?.toString() ?? '')
      setMusicalKey(stem.musicalKey ?? '')
      setTagsInput(stem.tags?.join(', ') ?? '')
      choose(stem.grant.slot)
      cost(formatXlm(stem.grant.minPrice))
      allow(stem.grant.allowedFlags)
      edit(stem.agreement)
      if (Number(stem.grant.validUntil) * 1000 > Date.now()) {
        from(utc(Number(stem.grant.validFrom) * 1000))
        until(utc(Number(stem.grant.validUntil) * 1000))
      }
      setPrevious(stem)
    }
    void restore(wallet).catch(e => { if (!closed) fail(issue(e)) })
    return () => { closed = true }
  }, [replaces, wallet])

  const seq = useRef(0)
  useEffect(() => {
    if (!audio) return
    const path = URL.createObjectURL(new Blob([audio.wavBytes], { type: 'audio/wav' }))
    url(path)
    return () => URL.revokeObjectURL(path)
  }, [audio])

  async function load(file?: File) {
    if (!file || busy) return
    const n = ++seq.current
    showTerms(false)
    setAudio(undefined)
    setAnalysis(undefined)
    fail('')
    done('')
    convert(true)
    try {
      const a = await normalize(file)
      if (seq.current === n) {
        const detected = analyzeAudio(a.pcm)
        setAudio(a)
        setAnalysis(detected)
        setBpm(detected.bpm !== null ? String(detected.bpm) : '')
        setMusicalKey(detected.musicalKey ?? '')
        name(file.name.replace(/\.[^.]+$/, ''))
      }
    } catch (e) {
      if (seq.current === n) fail(e instanceof Error && e.message.startsWith('Choose ')
        ? e.message : 'Could not decode this recording. Try exporting it as PCM WAV.')
    } finally {
      if (seq.current === n) convert(false)
    }
  }

  const offlineFile = location.protocol === 'file:'
  const validation = evaluatePublishDraft({
    hasAudio: Boolean(audio),
    hasWallet: Boolean(wallet),
    offlineFile,
    title,
    artistName,
    bpm,
    tagsInput,
    price,
    start,
    end,
    agreement,
  })

  const grantPreview =
    wallet && audio && validation.grantTermsValid && validation.minPriceStroops
      ? (() => {
          const { networkId, checkout, nativeSac } = TESTNET
          const grant = {
            networkId,
            checkout,
            nativeSac,
            slot,
            source: audio.pcmDigest,
            payee: wallet.account,
            musician: hex(StrKey.decodeEd25519PublicKey(wallet.account)),
            minPrice: validation.minPriceStroops,
            allowedFlags,
            useCode: 1,
            validFrom: seconds(start),
            validUntil: seconds(end),
            agreementDigest: hex(agreementDigest(agreement)),
          }
          return {
            grant,
            digest: hex(standingGrantDigest(enc(grant))),
          }
        })()
      : undefined

  const blockerMessage = (fieldId: PublishBlockerId) => {
    const blocker = validation.blockers.find((b) => b.id === fieldId)
    if (!blocker) return undefined
    if (blocker.kind === 'invalid' || touched[fieldId]) return blocker.message
    return undefined
  }

  const titleMissingAfterAudio = Boolean(audio) && !title.trim()
  const artistMissingAfterAudio = Boolean(audio) && !artistName.trim()
  const titleError = blockerMessage('title')
  const artistError = blockerMessage('artist')
  const bpmError = validation.fieldErrors.bpm
  const tagsError = validation.fieldErrors.tags
  const priceError = blockerMessage('price')
  const windowError = blockerMessage('window')
  const agreementError = blockerMessage('agreement')

  async function submit() {
    if (!wallet || !audio || !validation.canSign || !grantPreview) return
    wait(true)
    fail('')
    try {
      progress('Waiting for wallet signature…')
      const grantSignature = await wallet.signApproval('publish stem', grantPreview.digest)
      if (!verifyStandingGrant(enc(grantPreview.grant), unhex(grantSignature)))
        throw Error('The wallet signature did not match the payout account.')
      if (grantSignature === previous?.grantSignature)
        throw Error('Change the price, permissions, dates or agreement before publishing a new version.')
      if (previous?.active) progress('Confirm unlisting in your wallet…')
      const authorization = previous?.active ? await authorizeUnlist(wallet, previous.id) : undefined
      progress('Uploading recording…')
      done(
        await publish(
          {
            ...(previous && { replacesStemId: previous.id }),
            ...(authorization && { unlistAuthorization: authorization }),
            title: title.trim(),
            artistName: artistName.trim(),
            genre,
            bpm: validation.parsedBpm,
            musicalKey: musicalKey || null,
            energy: analysis?.energy ?? null,
            tags: validation.parsedTags,
            grant: grantPreview.grant,
            grantSignature,
            agreement,
          },
          audio.wavBytes,
        ),
      )
    } catch (e) {
      fail(issue(e))
    } finally {
      wait(false)
    }
  }

  if (replaces && !previous)
    return (
      <section className="fc-band sg-row">
        <p role={error ? 'alert' : 'status'}>
          {error || (wallet ? 'Loading recording…' : 'Connect the wallet that published this recording.')}
        </p>
        <a className="fc-btn fc-btn-secondary" href="#dashboard">Back to dashboard</a>
      </section>
    )

  if (id)
    return (
      <section className="fc-band sg-form">
        <h2>{title} published</h2>
        <p>
          {Number(seconds(start)) > Date.now() / 1000
            ? 'Your recording will appear when its license starts.'
            : 'Your recording is in the catalog. Open it in Studio with two external stems at 0 XLM (zero self-transfer).'}
        </p>
        <div className="sg-row">
          <a
            className="fc-btn fc-btn-primary sg-demo-link"
            href={'?stem=' + encodeURIComponent(id) + '#studio'}
            onClick={(e) => {
              e.preventDefault()
              history.replaceState(null, '', '?stem=' + encodeURIComponent(id) + '#publish')
              location.hash = 'studio'
            }}
          >
            Open in Studio
          </a>
          <a className="fc-btn fc-btn-secondary" href="#dashboard">View dashboard</a>
          <button
            type="button"
            className="fc-btn fc-btn-secondary"
            onClick={() => {
              if (previous) { location.hash = 'publish'; return }
              done('')
              setAudio(undefined)
              setAnalysis(undefined)
              setGenre('Electronic')
              setBpm('')
              setMusicalKey('')
              setTagsInput('')
              setTouched({})
              name('')
              showTerms(false)
              fail('')
            }}
          >
            Publish another stem
          </button>
        </div>
      </section>
    )

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!termsHeading.current?.getClientRects().length) {
          if (validation.recordingBlockers.length === 0) switchPanel(true)
          return
        }
        if (validation.canSign && !busy) void submit()
      }}
    >
      {previous && (
        <p className="fc-band">
          Updating {previous.title}. {previous.active && 'Your wallet will also ask you to unlist the current version. '}
          Existing licenses keep their original terms.
        </p>
      )}
      <fieldset disabled={busy} className="sg-publish" data-terms={terms}>
        <section className="fc-band sg-form">
          <h2 ref={recordingHeading} tabIndex={-1}>
            Recording
          </h2>
          <label
            ref={dropZoneRef}
            className="sg-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void load(e.dataTransfer.files[0])
            }}
          >
            {converting ? <span role="status">Converting to 48 kHz mono…</span> : audio ? (
              <>
                <SleevePrint id={audio.pcmDigest} />
                <span className="sg-wave">
                  <Wave pcm={audio.pcm} count={280} />
                </span>
                <span>{audio.summary} · 48 kHz mono · {(audio.frames / 48000).toFixed(2)} s</span>
              </>
            ) : (
              <>
                <IconUpload size={25} />
                Drop a recording here
                <span className="sp-field-hint">WAV, FLAC, AIFF, MP3 or OGG · 120 s · 128 MiB</span>
              </>
            )}
            <span className="fc-btn fc-btn-secondary fc-btn-sm">
              {audio ? 'Replace recording' : 'Choose recording'}
            </span>
            <input
              ref={recordingInputRef}
              className="sr-only"
              aria-label="Choose WAV, FLAC, AIFF, MP3 or OGG"
              type="file"
              accept={formats}
              onChange={(e) => {
                void load(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
          {!audio && error && <p role="alert">{error}</p>}
          {audio && (
            <>
              <audio ref={player} controls src={src} aria-label="Preview recording" />

              {analysis && (
                <div className="sg-analysis-bar" role="region" aria-label="Local audio analysis">
                  <div className="sg-analysis-metrics">
                    <span className="sg-analysis-metric">
                      <strong>BPM</strong>
                      <span className="sp-mono">{analysis.bpm ?? 'Unset'}</span>
                    </span>
                    <span className="sg-analysis-metric">
                      <strong>Key</strong>
                      <span className="sp-mono">
                        {analysis.musicalKey
                          ? `${analysis.musicalKey}${analysis.camelot ? ` (${analysis.camelot})` : ''}`
                          : 'Unset'}
                      </span>
                    </span>
                    <span className="sg-analysis-metric">
                      <strong>Energy</strong>
                      <span className="sp-mono">{Math.round(analysis.energy * 100)}%</span>
                    </span>
                    <span className="sg-analysis-metric">
                      <strong>Duration</strong>
                      <span className="sp-mono">{analysis.durationSeconds.toFixed(2)} s</span>
                    </span>
                  </div>
                  <div className="sg-analysis-metrics sg-levels" role="group" aria-label="Recording levels">
                    <span className="sg-analysis-metric">
                      <strong>Peak</strong>
                      <span className="sp-mono">{formatDb(audio.peakDb)} dBFS</span>
                    </span>
                    <span className="sg-analysis-metric">
                      <strong>RMS</strong>
                      <span className="sp-mono">{formatDb(audio.rmsDb)} dBFS</span>
                    </span>
                    <span className="sg-analysis-metric">
                      <strong>Integrated</strong>
                      <span className="sp-mono">{formatDb(audio.lufs)} LUFS</span>
                    </span>
                    {audio.clipping && <span role="status">Clipping risk. Lower the source level before publishing.</span>}
                  </div>

                </div>
              )}
            </>
          )}
          <div className="sg-metadata">
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-instrument">Instrument</label>
              </div>
              <select className="sp-select"
                id="publish-instrument"
                value={slot}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {parts.map((s, i) => (
                  <option key={s} value={i}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-genre">Genre</label>
              </div>
              <select className="sp-select"
                id="publish-genre"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
              >
                {!PUBLISH_GENRES.some(g => g === genre) && <option>{genre}</option>}
                {PUBLISH_GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-title">Title</label>
                {!title.trim() && (
                  <span className={titleMissingAfterAudio || titleError ? 'sg-req sg-req-missing' : 'sg-req'}>
                    {titleMissingAfterAudio || titleError ? 'Needed to sign' : 'Required'}
                  </span>
                )}
              </div>
              <input className="sp-input"
                ref={titleInputRef}
                id="publish-title"
                required
                maxLength={120}
                placeholder="Track name"
                value={title}
                aria-invalid={Boolean(titleError)}
                aria-describedby={titleError ? 'publish-title-err' : undefined}
                onBlur={() => setTouched((t) => ({ ...t, title: true }))}
                onChange={(e) => name(e.target.value)}
              />
              {titleError && (
                <span id="publish-title-err" className="sg-field-error">
                  {titleError}
                </span>
              )}
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-artist">Artist</label>
                {!artistName.trim() && (
                  <span className={artistMissingAfterAudio || artistError ? 'sg-req sg-req-missing' : 'sg-req'}>
                    {artistMissingAfterAudio || artistError ? 'Needed to sign' : 'Required'}
                  </span>
                )}
              </div>
              <input className="sp-input"
                ref={artistInputRef}
                id="publish-artist"
                required
                maxLength={120}
                placeholder="Artist name"
                value={artistName}
                aria-invalid={Boolean(artistError)}
                aria-describedby={artistError ? 'publish-artist-err' : undefined}
                onBlur={() => setTouched((t) => ({ ...t, artist: true }))}
                onChange={(e) => artist(e.target.value)}
              />
              {artistError && (
                <span id="publish-artist-err" className="sg-field-error">
                  {artistError}
                </span>
              )}
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-bpm">BPM</label>
                <span className="sg-req">Optional</span>
              </div>
              <input className="sp-input"
                ref={bpmInputRef}
                id="publish-bpm"
                type="number"
                min={40}
                max={240}
                inputMode="numeric"
                placeholder="e.g. 120"
                value={bpm}
                aria-invalid={Boolean(bpmError)}
                aria-describedby={bpmError ? 'publish-bpm-err' : undefined}
                onChange={(e) => setBpm(e.target.value)}
              />
              {bpmError && (
                <span id="publish-bpm-err" className="sg-field-error">
                  {bpmError}
                </span>
              )}
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-key">Musical key</label>
                <span className="sg-req">Optional</span>
              </div>
              <select className="sp-select"
                id="publish-key"
                value={musicalKey}
                onChange={(e) => setMusicalKey(e.target.value)}
              >
                <option value="">Unset</option>
                {MUSICAL_KEYS.map((k) => (
                  <option key={k.canonical} value={k.canonical}>
                    {k.canonical} ({k.camelot})
                  </option>
                ))}
              </select>
            </div>
            <div className="sg-field sg-span-full">
              <div className="sg-field-head">
                <label htmlFor="publish-tags">Tags</label>
                <span className="sg-req">Optional</span>
              </div>
              <input className="sp-input"
                ref={tagsInputRef}
                id="publish-tags"
                maxLength={180}
                placeholder="e.g. analog, warm, club"
                value={tagsInput}
                aria-invalid={Boolean(tagsError)}
                aria-describedby={tagsError ? 'publish-tags-err' : undefined}
                onChange={(e) => setTagsInput(e.target.value)}
              />
              {tagsError && (
                <span id="publish-tags-err" className="sg-field-error">
                  {tagsError}
                </span>
              )}
            </div>
          </div>
          {audio && <details className="sg-details">
            <summary>Audio fingerprint</summary>
            <Fingerprint label="PCM SHA-256" value={audio.pcmDigest} />
          </details>}
          <div className="sg-next-panel">
            {validation.recordingBlockers.length > 0 && (
              <div className="sg-readiness" data-ready="false" role="status" aria-live="polite">
                <div className="sg-readiness-head">
                  <StatusBadge tone="warn">Needed before terms</StatusBadge>
                  {validation.recordingBlockers.length === 1 && (
                    <span className="sg-readiness-copy">
                      {validation.recordingBlockers[0]!.message}
                    </span>
                  )}
                </div>
                <div className="sg-missing-list">
                  {validation.recordingBlockers.map((blocker) => (
                    <button
                      key={blocker.id}
                      type="button"
                      className="sg-missing-chip"
                      onClick={() => focusBlocker(blocker)}
                    >
                      <span>{blocker.label}</span>
                      <IconArrowRight size={12} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              className="fc-btn fc-btn-primary sg-next"
              disabled={validation.recordingBlockers.length > 0}
              onClick={() => switchPanel(true)}
            >
              Set license terms
            </button>
          </div>
        </section>
        <section className="fc-band sg-form">
          <div className="sg-row">
            <h2 ref={termsHeading} tabIndex={-1}>
              License terms
            </h2>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm sg-next"
              onClick={() => switchPanel(false)}
            >
              Edit recording
            </button>
          </div>
          <p className="sg-current">
            {title} · {artistName} · {parts[slot]}
          </p>
          <div className="sg-grid">
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-price">Minimum XLM</label>
                {!price.trim() && (
                  <span className="sg-req sg-req-missing">Needed to sign</span>
                )}
              </div>
              <input className="sp-input"
                ref={priceInputRef}
                id="publish-price"
                required
                inputMode="decimal"
                placeholder="e.g. 2"
                value={price}
                aria-invalid={Boolean(priceError)}
                aria-describedby={priceError ? 'publish-price-err' : undefined}
                onBlur={() => setTouched((t) => ({ ...t, price: true }))}
                onChange={(e) => cost(e.target.value)}
              />
              {priceError && (
                <span id="publish-price-err" className="sg-field-error">
                  {priceError}
                </span>
              )}
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-start">Starts · UTC</label>
              </div>
              <input className="sp-input"
                ref={startInputRef}
                id="publish-start"
                type="datetime-local"
                required
                value={start}
                aria-invalid={Boolean(windowError)}
                onBlur={() => setTouched((t) => ({ ...t, window: true }))}
                onChange={(e) => from(e.target.value)}
              />
            </div>
            <div className="sg-field">
              <div className="sg-field-head">
                <label htmlFor="publish-end">Ends · UTC</label>
              </div>
              <input className="sp-input"
                ref={endInputRef}
                id="publish-end"
                type="datetime-local"
                required
                value={end}
                aria-invalid={Boolean(windowError)}
                onBlur={() => setTouched((t) => ({ ...t, window: true }))}
                onChange={(e) => until(e.target.value)}
              />
            </div>
          </div>
          {windowError && (
            <span className="sg-field-error">
              {windowError}
            </span>
          )}
          <fieldset className="sg-permissions">
            <legend>Allowed uses and edits</legend>
            {labels.map((s, i) => (
              <label key={s}>
                <input
                  type="checkbox"
                  checked={!!(allowedFlags & (1 << i))}
                  onChange={() => allow(allowedFlags ^ (1 << i))}
                />
                {s}
              </label>
            ))}
          </fieldset>
          <div className="sg-field">
            <div className="sg-field-head">
              <label htmlFor="publish-agreement">License agreement</label>
              {!agreement.trim() && (
                <span className="sg-req sg-req-missing">Needed to sign</span>
              )}
            </div>
            <textarea className="sp-textarea"
              ref={agreementInputRef}
              id="publish-agreement"
              rows={2}
              required
              value={agreement}
              aria-invalid={Boolean(agreementError)}
              aria-describedby={agreementError ? 'publish-agreement-err' : undefined}
              onBlur={() => setTouched((t) => ({ ...t, agreement: true }))}
              onChange={(e) => edit(e.target.value)}
            />
            {agreementError && (
              <span id="publish-agreement-err" className="sg-field-error">
                {agreementError}
              </span>
            )}
          </div>
          {(allowedFlags & 3) !== 3 && (
            <p role="alert">
              Studio checkout requires distribution and source handoff. Producers can preview this recording
              only.
            </p>
          )}
          <p className="sp-field-hint">
            Sign only for recordings you control. Repeat sales end at expiry.
          </p>
          <details className="sg-details">
            <summary>Public preview and standing grant</summary>
            <p>The marked preview, agreement and payout address will be public.</p>
            {grantPreview && <Fingerprint label="Standing grant" value={grantPreview.digest} />}
          </details>
          <div
            className="sg-readiness"
            data-ready={validation.canSign ? 'true' : 'false'}
            role="status"
            aria-live="polite"
          >
            {validation.canSign ? (
              <>
                <div className="sg-readiness-head">
                  <StatusBadge tone="pass">Ready to sign</StatusBadge>
                </div>
                <p className="sg-readiness-copy">
                  {previous?.active
                    ? `Your wallet will sign the new grant for ${title.trim()} by ${artistName.trim()} and unlist the active version.`
                    : `${title.trim()} · ${artistName.trim()}`}
                </p>
              </>
            ) : (
              <>
                <div className="sg-readiness-head">
                  <StatusBadge tone="warn">Missing to sign</StatusBadge>
                  {validation.blockers.length === 1 && (
                    <p className="sg-readiness-copy">{validation.blockers[0]!.message}</p>
                  )}
                </div>
                <div className="sg-missing-list">
                  {validation.blockers.map((blocker) => (
                    <button
                      key={blocker.id}
                      type="button"
                      className="sg-missing-chip"
                      onClick={() => focusBlocker(blocker)}
                    >
                      <span>{blocker.label}</span>
                      <IconArrowRight size={12} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {error && audio && <p role="alert">{error}</p>}
          <div className="sg-row">
            <button
              className="fc-btn fc-btn-primary"
              disabled={!validation.canSign || converting}
            >
              <span aria-live="polite">{busy ? publishStatus : 'Publish & Sign'}</span>
            </button>
            {!wallet && !offlineFile && (
              <>
                <button
                  ref={walletBtnRef}
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  disabled={walletBusy}
                  onClick={() => void connectSession()}
                >
                  {walletBusy ? 'Activating…' : 'Use Testnet wallet'}
                </button>
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-sm"
                  disabled={walletBusy}
                  onClick={() => setPickerOpen(true)}
                >
                  Connect wallet
                </button>
              </>
            )}
          </div>
        </section>
      </fieldset>
    </form>
  )
}
