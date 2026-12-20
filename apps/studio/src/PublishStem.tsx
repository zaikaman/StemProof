import { RecordingCover } from './catalog/RecordingCover'
import { useState, useEffect, useRef } from 'react'
import {
  Select,
  StudioHeading,
  IconUpload,
  IconArrowRight,
  Fingerprint,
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
  type PublishBlockerId,
} from './catalog/publishValidation'
import { StudioWallet, useWallet } from './wallet/WalletContext'
import { RATE } from './timeline/units'
import { Preview } from './publish/Preview'
import { Tape } from './publish/Tape'
import './publish/release.css'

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
  const { busy: walletBusy, setPickerOpen } = useWallet()
  const [audio, setAudio] = useState<Awaited<ReturnType<typeof normalize>>>()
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
  const [stage, setStage] = useState<'recording' | 'terms' | 'review'>('recording')
  const heading = useRef<HTMLHeadingElement>(null)
  const [dragging, drag] = useState(false)
  const [details, expand] = useState(false)
  const [permissions, customize] = useState(false)
  const blocked = labels.filter((_, i) => !(allowedFlags & (1 << i)))
  const permitted = labels.filter((_, i) => allowedFlags & (1 << i))
  const previewOnly = (allowedFlags & 3) !== 3

  useEffect(() => {
    if (id) {
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }, [id])

  function move(next: typeof stage) {
    fail('')
    setStage(next)
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    })
  }

  function advance() {
    if (busy || converting || !audio) return
    const problem = stage === 'recording' ? validation.recordingBlockers[0]
      : validation.blockers.find(b => b.id !== 'wallet')
    if (problem) {
      const { id } = problem
      setTouched(t => ({ ...t, [id]: true }))
      if (id === 'bpm' || id === 'tags') expand(true)
      const field = id === 'window' ? (!start ? 'start' : 'end') : id
      requestAnimationFrame(() => document.getElementById('publish-' + field)?.focus())
      return
    }
    move(stage === 'recording' ? 'terms' : 'review')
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
  async function load(file?: File) {
    if (!file || busy) return
    const n = ++seq.current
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
        name(file.name.replace(/\.[^.]+$/, '').slice(0, 120))
        setTouched({})
        move('recording')
      }
    } catch (e) {
      if (seq.current !== n) return
      const message = e instanceof Error && e.message.startsWith('Choose ')
        ? e.message : 'Could not decode this recording. Try exporting it as PCM WAV.'
      fail(audio ? message + ' Your previous recording is still selected.' : message)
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

  function field(id: PublishBlockerId) {
    const invalid = Boolean(blockerMessage(id))
    return {
      'aria-invalid': invalid,
      'aria-describedby': invalid ? 'publish-' + id + '-err' : undefined,
      onBlur: () => setTouched(t => ({ ...t, [id]: true })),
    }
  }
  function feedback(id: PublishBlockerId) {
    const message = blockerMessage(id)
    return message && <span id={'publish-' + id + '-err'} role="alert" className="sg-field-error">{message}</span>
  }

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
      <section className="sp-card publish-result sg-form">
        {audio && <RecordingCover stem={{ title, grant: { source: audio.pcmDigest, slot } }} />}
        <h1 ref={heading} className="fc-page-title" tabIndex={-1}>{title.trim()} published</h1>
        <p>
          {Number(seconds(start)) > Date.now() / 1000
            ? 'Your recording will appear when its license starts.'
            : 'Your recording is in the catalog. You can use your own stem in Studio for 0 XLM.'}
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
              move('recording')
              expand(false)
              customize(false)
              fail('')
            }}
          >
            Publish another stem
          </button>
        </div>
      </section>
    )

  const filePicker = (
    <input id="publish-file" type="file" className="sr-only" accept={formats}
      disabled={busy || converting} aria-label="Choose WAV, FLAC, AIFF, MP3 or OGG"
      onChange={e => {
        void load(e.target.files?.[0])
        e.target.value = ''
      }} />
  )

  const stem = audio && { title, grant: { source: audio.pcmDigest, slot } }
  const headline = !audio ? 'Publish a stem' : stage === 'recording' ? 'Recording details'
    : stage === 'terms' ? 'License terms' : 'Review and sign'

  return (
    <>
      <StudioHeading title={headline} headingRef={heading}>
        <p>{!audio ? 'Your audio stays on this device until you publish.'
          : stage === 'recording' ? 'Check the recording and add your credits.'
          : stage === 'terms' ? 'Set the price and choose what producers can do with your recording.'
          : 'Check the listing before signing with your payout wallet.'}</p>
      </StudioHeading>
      {!audio ? (
        <section className="release-entry">
          <label className="release-drop" data-over={dragging} aria-busy={converting}
            onDragOver={e => { e.preventDefault(); drag(true) }}
            onDragLeave={() => drag(false)}
            onDrop={e => {
              e.preventDefault()
              drag(false)
              if (e.dataTransfer.files.length > 1) fail('Choose one recording at a time.')
              else void load(e.dataTransfer.files[0])
            }}>
            {filePicker}
            <Tape />
            <strong role="status">{converting ? 'Preparing your recording…' : dragging ? 'Release to load' : 'Drop a recording here'}</strong>
            <span className="release-spec">WAV, FLAC, AIFF, MP3 or OGG <span>Up to 120 seconds · 128 MiB</span></span>
            {!converting && <span className="fc-btn fc-btn-primary"><IconUpload size={17} />Choose recording</span>}
          </label>
          {error && <p role="alert">{error}</p>}
        </section>
      ) : (
        <form className="release-form" noValidate onSubmit={e => {
          e.preventDefault()
          if (stage !== 'review') advance()
        }}>
          {previous && <p className="release-notice">Updating {previous.title}. Existing licenses keep their terms.
            {previous.active && ' Signing will unlist the current version.'}</p>}
          {previous&&stage==='review'&&<div className="sp-field-hint">
            <p>Minimum XLM · {formatXlm(previous.grant.minPrice)} to {price}</p>
            <p>UTC dates · {utc(Number(previous.grant.validFrom)*1000)} – {utc(Number(previous.grant.validUntil)*1000)} to {start} – {end}</p>
            <p>Allowed edits · {previous.grant.allowedFlags===allowedFlags?'Unchanged':labels.flatMap((label,i)=>((previous.grant.allowedFlags^allowedFlags)&(1<<i))?[label+((allowedFlags&(1<<i))?' allowed':' locked')]:[]).join(', ')}</p>
          </div>}
          <fieldset disabled={busy || converting} className="release-page">
            <div className="release-track">
              {stem && <RecordingCover stem={stem} />}
              {stage === 'recording' ? (
                <div className="release-player">
                  <Preview key={audio.pcmDigest} audio={audio} />
                  <div className="release-source">
                    <span>{audio.summary} · 48 kHz mono · {(audio.frames / RATE).toFixed(2)} s</span>
                    <label className="release-link">{filePicker}{converting ? 'Preparing…' : 'Replace recording'}</label>
                  </div>
                </div>
              ) : (
                <>
                  <div><strong>{title.trim()}</strong><p>{artistName.trim()} · {parts[slot]} · {genre}</p></div>
                  <button className="release-link" type="button" onClick={() => move('recording')}>Edit recording</button>
                </>
              )}
            </div>
            {stage === 'recording' && error && <p role="alert">{error}</p>}
            {stage === 'recording' && <>
              {audio.clipping && <p role="status" className="release-notice">Clipping risk. Lower the source level before publishing.</p>}
              <div className="release-fields">
                <div>
                  <label htmlFor="publish-title">Title</label>
                  <input className="sp-input" id="publish-title" required maxLength={120} placeholder="Track name"
                    value={title} onChange={e => name(e.target.value)}
                    {...field('title')} />
                  {feedback('title')}
                </div>
                <div>
                  <label htmlFor="publish-artist">Artist</label>
                  <input className="sp-input" id="publish-artist" required maxLength={120} placeholder="Artist or credit name"
                    value={artistName} onChange={e => artist(e.target.value)}
                    {...field('artist')} />
                  {feedback('artist')}
                </div>
                <div>
                  <label htmlFor="publish-instrument">Instrument</label>
                  <Select id="publish-instrument" value={slot} onChange={e => choose(Number(e.target.value))}>
                    {parts.map((s, i) => <option key={s} value={i}>{s}</option>)}
                  </Select>
                </div>
                <div>
                  <label htmlFor="publish-genre">Genre</label>
                  <Select id="publish-genre" value={genre} onChange={e => setGenre(e.target.value)}>
                    {!PUBLISH_GENRES.some(g => g === genre) && <option>{genre}</option>}
                    {PUBLISH_GENRES.map(g => <option key={g}>{g}</option>)}
                  </Select>
                </div>
              </div>
              <details className="release-fold" open={details} onToggle={e => expand(e.currentTarget.open)}>
                <summary>Tempo, key and tags <span>Optional</span></summary>
                <div className="release-fields">
                  <div>
                    <label htmlFor="publish-bpm">BPM</label>
                    <input className="sp-input" id="publish-bpm" type="number" min={40} max={240} inputMode="numeric"
                      placeholder="Unset" value={bpm} onChange={e => setBpm(e.target.value)} {...field('bpm')} />
                    {feedback('bpm')}
                  </div>
                  <div>
                    <label htmlFor="publish-key">Musical key</label>
                    <Select id="publish-key" value={musicalKey} onChange={e => setMusicalKey(e.target.value)}>
                      <option value="">Unset</option>
                      {MUSICAL_KEYS.map(k => <option key={k.canonical} value={k.canonical}>{k.canonical} ({k.camelot})</option>)}
                    </Select>
                  </div>
                  <div className="release-wide">
                    <label htmlFor="publish-tags">Tags</label>
                    <input className="sp-input" id="publish-tags" maxLength={180} placeholder="e.g. analog, warm, club"
                      value={tagsInput} onChange={e => setTagsInput(e.target.value)} {...field('tags')} />
                    {feedback('tags')}
                  </div>
                </div>
              </details>
              {analysis && (
                <details className="release-fold">
                  <summary>Audio analysis <span>{analysis.bpm && analysis.bpm + ' BPM'}{analysis.bpm && analysis.musicalKey && ' · '}{analysis.musicalKey}</span></summary>
                  <div role="region" aria-label="Local audio analysis" className="release-analysis">
                    <p>Local estimates · {Math.round(analysis.energy * 100)}% energy{analysis.camelot && ' · ' + analysis.camelot}</p>
                    <div role="group" aria-label="Recording levels">
                      <span>Peak {formatDb(audio.peakDb)} dBFS</span>
                      <span>RMS {formatDb(audio.rmsDb)} dBFS</span>
                      <span>Integrated {formatDb(audio.lufs)} LUFS</span>
                    </div>
                    <div>Audio fingerprint <Fingerprint label="PCM SHA-256" value={audio.pcmDigest} /></div>
                  </div>
                </details>
              )}
              <div className="release-actions">
                <button className="fc-btn fc-btn-primary" type="submit">Set license terms <IconArrowRight size={16} /></button>
              </div>
            </>}
            {stage === 'terms' && <>
              <div className="release-fields release-window">
                <div>
                  <label htmlFor="publish-price">Minimum XLM</label>
                  <input className="sp-input" id="publish-price" required inputMode="decimal"
                    value={price} onChange={e => cost(e.target.value)} {...field('price')} />
                  {feedback('price')}
                </div>
                <div>
                  <label htmlFor="publish-start">Starts · UTC</label>
                  <input className="sp-input" id="publish-start" type="datetime-local" required
                    value={start} onChange={e => from(e.target.value)} {...field('window')} />
                </div>
                <div>
                  <label htmlFor="publish-end">Ends · UTC</label>
                  <input className="sp-input" id="publish-end" type="datetime-local" required
                    value={end} onChange={e => until(e.target.value)} {...field('window')} />
                </div>
                {feedback('window')}
              </div>
              <details className="release-fold" open={permissions} onToggle={e => customize(e.currentTarget.open)}>
                <summary>Permissions <span>{blocked.length ? blocked.length + ' locked' : 'All allowed'}</span></summary>
                <fieldset className="release-uses">
                  <legend className="sr-only">Allowed uses and edits</legend>
                  {labels.map((label, i) => (
                    <label key={label}>
                      <input type="checkbox" checked={!!(allowedFlags & (1 << i))} onChange={() => allow(allowedFlags ^ (1 << i))} />
                      {label}
                    </label>
                  ))}
                </fieldset>
              </details>
              {previewOnly && <p role="alert">Producers can only preview this stem. Checkout requires distribution and source handoff.</p>}
              <div className="release-agreement">
                <label htmlFor="publish-agreement">License agreement</label>
                <textarea className="sp-textarea" id="publish-agreement" required rows={3}
                  value={agreement} onChange={e => edit(e.target.value)} {...field('agreement')} />
                {feedback('agreement')}
              </div>
              <div className="release-actions">
                <button className="fc-btn fc-btn-primary" type="submit">Review listing <IconArrowRight size={16} /></button>
              </div>
            </>}
            {stage === 'review' && <>
              <section className="release-review">
                <div className="release-source">
                  <strong>{formatXlm(validation.minPriceStroops!)} XLM {previewOnly ? '· Preview only' : 'per license'}</strong>
                  <button className="release-link" type="button" onClick={() => move('terms')}>Edit terms</button>
                </div>
                <p>{start.replace('T', ' ')} to {end.replace('T', ' ')} UTC</p>
                {permitted.length > 0 && <p>Allowed · {permitted.join(', ')}</p>}
                {blocked.length > 0 && <p>Locked · {blocked.join(', ')}</p>}
                <p className="release-text">{agreement}</p>
              </section>
              <div className="release-sign">
                <p>Only sign for recordings you control. The marked preview, agreement and payout address will be public.</p>
                {wallet && <div className="release-payout">Payout wallet <StudioWallet /></div>}
                {grantPreview && <details className="release-fold">
                  <summary>Standing grant</summary>
                  <Fingerprint label="Standing grant digest" value={grantPreview.digest} />
                </details>}
                {!wallet && <p>{validation.blockers.find(b => b.id === 'wallet')?.message}</p>}
                {error && <p role="alert">{error}</p>}
              </div>
              <div className="release-actions">
                {!wallet && !offlineFile ? (
                  <button type="button" className="fc-btn fc-btn-primary" disabled={walletBusy}
                    onClick={() => setPickerOpen(true)}>Choose payout wallet</button>
                ) : (
                  <button type="button" className="fc-btn fc-btn-primary" disabled={!validation.canSign || busy}
                    onClick={() => void submit()}>
                    <span aria-live="polite">{busy ? publishStatus : 'Publish & Sign'}</span>
                  </button>
                )}
              </div>
            </>}
          </fieldset>
        </form>
      )}
    </>
  )
}
