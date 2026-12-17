import { useState, useEffect, useRef } from 'react'
import { Wave, IconUpload, SleevePrint, Fingerprint } from '@stemproof/ui'
import { StrKey, type PayoutWallet } from '@stemproof/stellar'
import { standingGrantDigest, agreementDigest, verifyStandingGrant } from '@stemproof/generated/stemproof.js'
import { unhex } from './keys/keyfile'
import { parseXlm } from './orders/money'
import { normalize } from './catalog/audioConvert'
import { parts, labels, publish, TESTNET, utc, seconds, enc, hex, issue } from './catalog/api'

export function PublishStem({ wallet }: { wallet: PayoutWallet | undefined }) {
  const [audio, setAudio] = useState<Awaited<ReturnType<typeof normalize>>>()
  const [src, url] = useState('')
  const [title, name] = useState(''),
    [artistName, artist] = useState('')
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
    setAudio(undefined)
    fail('')
    done('')
    try {
      const a = await normalize(file)
      if (seq.current === n) {
        setAudio(a)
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
    if (
      grant.minPrice === '0' ||
      !(Number(grant.validUntil) > Math.max(Date.now() / 1000, Number(grant.validFrom)))
    )
      throw Error('Enter a positive price and a valid license window.')
    return { grant, digest: hex(standingGrantDigest(enc(grant))) }
  }
  let ready, problem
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
      done(await publish({ title, artistName, grant: item.grant, grantSignature, agreement }, audio.wavBytes))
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
            : 'Your recording is in the catalog.'}
        </p>
        <a
          href={'?stem=' + encodeURIComponent(id) + '#studio'}
          onClick={(e) => {
            e.preventDefault()
            history.replaceState(null, '', '?stem=' + encodeURIComponent(id) + '#publish')
            location.hash = 'studio'
          }}
        >
          Open in Studio
        </a>
      </section>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <fieldset disabled={busy}>
        <section className="fc-band sg-form">
          <h2>Recording</h2>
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
            <span className="fc-btn fc-btn-secondary">
              {audio ? 'Replace recording' : 'Choose recording'}
            </span>
            <input
              className="sr-only"
              aria-label="Choose WAV"
              type="file"
              accept=".wav"
              onChange={(e) => void load(e.target.files?.[0])}
            />
          </label>
          {audio && (
            <>
              <audio controls src={src} />
              <Fingerprint label="PCM SHA-256" value={audio.pcmDigest} />
            </>
          )}
          <div className="sg-grid">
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
              Title
              <input required maxLength={120} value={title} onChange={(e) => name(e.target.value)} />
            </label>
            <label>
              Artist
              <input required maxLength={120} value={artistName} onChange={(e) => artist(e.target.value)} />
            </label>
          </div>
        </section>
        <section className="fc-band sg-form">
          <h2>Standing terms</h2>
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
          <div className="sg-row">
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
          </div>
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
          {(problem || error) && <p role="alert">{problem || error}</p>}
          <div className="sg-row">
            <button
              className="fc-btn fc-btn-primary"
              disabled={!ready || !title.trim() || !artistName.trim()}
            >
              {busy ? 'Publishing…' : 'Sign standing grant & publish'}
            </button>
            {!wallet && 'Connect a wallet to sign.'}
          </div>
        </section>
      </fieldset>
    </form>
  )
}
