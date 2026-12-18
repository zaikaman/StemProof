import { useState, useEffect, useRef } from 'react'
import { Wave, IconUpload, SleevePrint, Fingerprint } from '@stemproof/ui'
import { StrKey, type PayoutWallet } from '@stemproof/stellar'
import { standingGrantDigest, agreementDigest, verifyStandingGrant } from '@stemproof/generated/stemproof.js'
import { unhex } from './keys/keyfile'
import { parseXlm } from './orders/money'
import { normalize } from './catalog/audioConvert'
import { analyzeAudio, type AudioAnalysis } from './catalog/audioAnalysis'
import { MUSICAL_KEYS, parts, labels, publish, TESTNET, utc, seconds, enc, hex, issue } from './catalog/api'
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

export function PublishStem({ wallet }: { wallet: PayoutWallet | undefined }) {
  const { busy: walletBusy, connectSession } = useWallet()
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
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [id, done] = useState('')
  const [terms, showTerms] = useState(false)
  const recordingHeading = useRef<HTMLHeadingElement>(null)
  const player = useRef<HTMLAudioElement>(null)
  const termsHeading = useRef<HTMLHeadingElement>(null)
  function switchPanel(next: boolean) {
    player.current?.pause()
    showTerms(next)
    requestAnimationFrame(() => {
      const heading = next ? termsHeading : recordingHeading
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    })
  }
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
    try {
      const a = await normalize(file)
      if (seq.current === n) {
        const detected = analyzeAudio(a.pcm)
        setAudio(a)
        setAnalysis(detected)
        setBpm(detected.bpm !== null ? String(detected.bpm) : '')
        setMusicalKey(detected.musicalKey ?? '')
        name(file.name.replace(/\.wav$/i, ''))
      }
    } catch {
      if (seq.current === n) fail('Could not decode this recording. Choose a WAV up to 128 MiB.')
    }
  }
  function prepare() {
    if (!wallet || !audio) return
    if (
      !agreement.trim() ||
      new TextEncoder().encode(agreement).length > 16384 ||
      /\p{Cc}/u.test(agreement.replace(/[\t\n\r]/g, ''))
    )
      throw Error('Enter up to 16,384 bytes of agreement text.')
    const { networkId, checkout, nativeSac } = TESTNET
    const grant = {
      networkId,
      checkout,
      nativeSac,
      slot,
      source: audio.pcmDigest,
      payee: wallet.account,
      musician: hex(StrKey.decodeEd25519PublicKey(wallet.account)),
      minPrice: parseXlm(price).toString(),
      allowedFlags,
      useCode: 1,
      validFrom: seconds(start),
      validUntil: seconds(end),
      agreementDigest: hex(agreementDigest(agreement)),
    }
    let parsedBpm: number | null = null
    if (bpm.trim()) {
      const n = Number(bpm.trim())
      if (!Number.isInteger(n) || n < 40 || n > 240) {
        throw Error('Enter a whole BPM between 40 and 240, or leave BPM blank.')
      }
      parsedBpm = n
    }
    const parsedTags: string[] = []
    const seenTags = new Set<string>()
    for (const part of tagsInput.split(',')) {
      const tag = part.trim()
      if (!tag) continue
      if (tag.length > 24 || /\p{Cc}/u.test(tag)) {
        throw Error('Each tag must be 1 to 24 characters without control characters.')
      }
      const key = tag.toLowerCase()
      if (!seenTags.has(key)) {
        seenTags.add(key)
        parsedTags.push(tag)
      }
    }
    if (parsedTags.length > 8) {
      throw Error('Enter at most 8 tags.')
    }
    if (
      grant.minPrice === '0' ||
      !(Number(grant.validUntil) > Math.max(Date.now() / 1000, Number(grant.validFrom)))
    )
      throw Error('Enter a positive price and a valid license window.')
    return {
      grant,
      digest: hex(standingGrantDigest(enc(grant))),
      parsedBpm,
      parsedTags,
    }
  }
  let ready: ReturnType<typeof prepare>, problem
  try {
    ready = prepare()
  } catch (e) {
    problem = issue(e)
  }
  async function submit() {
    const item = prepare()
    if (!wallet || !audio || !item) return
    wait(true)
    fail('')
    try {
      const grantSignature = await wallet.signApproval('publish stem', item.digest)
      if (!verifyStandingGrant(enc(item.grant), unhex(grantSignature)))
        throw Error('The wallet signature did not match the payout account.')
      done(
        await publish(
          {
            title,
            artistName,
            genre,
            bpm: item.parsedBpm,
            musicalKey: musicalKey || null,
            energy: analysis?.energy ?? null,
            tags: item.parsedTags,
            grant: item.grant,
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
          <button
            type="button"
            className="fc-btn fc-btn-secondary"
            onClick={() => {
              done('')
              setAudio(undefined)
              setAnalysis(undefined)
              setGenre('Electronic')
              setBpm('')
              setMusicalKey('')
              setTagsInput('')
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
          if (audio && title.trim() && artistName.trim()) switchPanel(true)
          return
        }
        if (ready && title.trim() && artistName.trim() && !busy) void submit()
      }}
    >
      <fieldset disabled={busy} className="sg-publish" data-terms={terms}>
        <section className="fc-band sg-form">
          <h2 ref={recordingHeading} tabIndex={-1}>
            Recording
          </h2>
          <label
            className="sg-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void load(e.dataTransfer.files[0])
            }}
          >
            {audio ? (
              <>
                <SleevePrint id={audio.pcmDigest} />
                <span className="sg-wave">
                  <Wave pcm={audio.pcm} count={280} />
                </span>
                {audio.summary} · {(audio.frames / 48000).toFixed(2)} s
              </>
            ) : (
              <>
                <IconUpload size={25} />
                Drop a WAV here
                <span className="sp-field-hint">Up to 30 seconds · 48 kHz mono · 16-bit PCM</span>
              </>
            )}
            <span className="fc-btn fc-btn-secondary fc-btn-sm">
              {audio ? 'Replace recording' : 'Choose recording'}
            </span>
            <input
              className="sr-only"
              aria-label="Choose WAV"
              type="file"
              accept=".wav"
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
              <Fingerprint label="PCM SHA-256" value={audio.pcmDigest} />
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
                  <p className="sp-field-hint">
                    Estimated locally from PCM. Confirm or edit below before signing.
                  </p>
                </div>
              )}
            </>
          )}
          <div className="sg-metadata">
            <label>
              Instrument
              <select value={slot} onChange={(e) => choose(Number(e.target.value))}>
                {parts.map((s, i) => (
                  <option key={s} value={i}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Genre
              <select value={genre} onChange={(e) => setGenre(e.target.value)}>
                {PUBLISH_GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input required maxLength={120} value={title} onChange={(e) => name(e.target.value)} />
            </label>
            <label>
              Artist
              <input required maxLength={120} value={artistName} onChange={(e) => artist(e.target.value)} />
            </label>
            <label>
              BPM
              <input
                type="number"
                min={40}
                max={240}
                inputMode="numeric"
                placeholder="e.g. 120"
                value={bpm}
                onChange={(e) => setBpm(e.target.value)}
              />
            </label>
            <label>
              Musical key
              <select value={musicalKey} onChange={(e) => setMusicalKey(e.target.value)}>
                <option value="">Unset</option>
                {MUSICAL_KEYS.map((k) => (
                  <option key={k.canonical} value={k.canonical}>
                    {k.canonical} ({k.camelot})
                  </option>
                ))}
              </select>
            </label>
            <label className="sg-span-full">
              Tags
              <input
                maxLength={180}
                placeholder="e.g. analog, warm, club"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            className="fc-btn fc-btn-primary sg-next"
            disabled={!audio || !title.trim() || !artistName.trim()}
            onClick={() => switchPanel(true)}
          >
            Set license terms
          </button>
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
            <label>
              Minimum XLM
              <input required inputMode="decimal" value={price} onChange={(e) => cost(e.target.value)} />
            </label>
            <label>
              Starts · UTC
              <input type="datetime-local" required value={start} onChange={(e) => from(e.target.value)} />
            </label>
            <label>
              Ends · UTC
              <input type="datetime-local" required value={end} onChange={(e) => until(e.target.value)} />
            </label>
          </div>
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
          <label>
            License agreement
            <textarea rows={3} required value={agreement} onChange={(e) => edit(e.target.value)} />
          </label>
          {(allowedFlags & 3) !== 3 && (
            <p role="alert">
              Studio checkout requires distribution and source handoff. Producers can preview this recording
              only.
            </p>
          )}
          <p className="sp-field-hint">
            The audio, agreement and payout address will be public. Only publish recordings you control. The
            signature authorizes repeat purchases until expiry.
          </p>
          {ready && <Fingerprint label="Standing grant" value={ready.digest} />}
          {(problem || (error && audio)) && <p role="alert">{problem || error}</p>}
          <div className="sg-row">
            <button
              className="fc-btn fc-btn-primary"
              disabled={!ready || !title.trim() || !artistName.trim()}
            >
              {busy ? 'Publishing…' : 'Sign standing grant & publish'}
            </button>
            {!wallet && location.protocol !== 'file:' && (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                disabled={walletBusy}
                onClick={() => void connectSession()}
              >
                {walletBusy ? 'Activating…' : 'Use Testnet wallet'}
              </button>
            )}
            {!wallet && 'Connect a wallet to sign.'}
          </div>
        </section>
      </fieldset>
    </form>
  )
}
