import { useState } from 'react'
import {
  Fingerprint,
  GridTick,
  IconFile,
  IconUpload,
  Instrument,
  StatusBadge,
  formatUtcSeconds,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
} from '@stemproof/ui'
import type { KeySession } from '../keys/session'
import { importMonoFile } from '../media/import'
import { formatXlm, parseXlm } from '../orders/money'
import { offerDigest, parseOffer, type Offer } from './exchange'
import { createQuote, parseRequest, type RequestFile, type Source } from './quote'
import { signConsent } from './sign'
import { hex, parts, read, readFile, reason, savePrivate, unhex } from './wire'

const rights = [
  ['Finished distribution', 'Release finished mix'],
  ['Recipient source handoff', 'Share isolated stems'],
  ['Trim', 'Adjust in/out bounds'],
  ['Entrance offset', 'Shift track start'],
  ['Gain', 'Adjust volume level'],
  ['Mute', 'Mute track'],
  ['Recut', 'Create shorter cuts'],
  ['Human review required', 'Require manual review'],
] as const

export function Arrangement({ recipe }: { recipe: string | null }) {
  if (recipe === null) {
    return <p className="sp-field-hint">Flexible arrangement within agreed permissions.</p>
  }
  const data = new DataView(unhex(recipe, 57).buffer)
  const frames = data.getUint32(2)
  return (
    <section className="sp-card-subtle arrangement-box">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4>Fixed original arrangement</h4>
        <span className="sp-mono">{(frames / 48000).toFixed(2)} s · {frames} frames</span>
      </div>
      <div className="overflow-x-auto mt-2">
        <table className="sp-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Trim</th>
              <th>Entrance</th>
              <th>Gain</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((part, i) => {
              const pos = 6 + i * 17
              const inF = data.getUint32(pos)
              const outF = data.getUint32(pos + 4)
              const startF = data.getUint32(pos + 8)
              const gain = data.getUint32(pos + 12)
              const muted = data.getUint8(pos + 16)
              return (
                <tr key={part}>
                  <td><strong className="capitalize">{part}</strong></td>
                  <td className="sp-mono">frames [{inF}, {outF})</td>
                  <td className="sp-mono">entrance {startF}</td>
                  <td className="sp-mono">{Math.round((gain / 65536) * 100)}% (gain {gain}/65536)</td>
                  <td>{muted ? 'muted' : 'unmuted'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function identify(raw: string) {
  return (read(raw) as { schema: string }).schema === 'stemproof/request/1'
    ? parseRequest(raw)
    : parseOffer(raw)
}

export function MusicianReview({ session }: { session: KeySession | null }) {
  const [file, setFile] = useState<RequestFile | Offer>()
  const [fileName, setFileName] = useState('')
  const [source, setSource] = useState<Source>()
  const [sourceName, setSourceName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [flags, setFlags] = useState(0)
  const [approved, setApproved] = useState(false)
  const [deadlineInput, setDeadlineInput] = useState(() =>
    unixSecondsToUtcInput(Math.floor(Date.now() / 1000) + 86400),
  )

  const offer = file?.schema === 'stemproof/offer/1' ? file : undefined
  const request = file?.schema === 'stemproof/request/1' ? file : undefined
  const context = request ?? offer?.purchase
  const terms = request?.terms ?? offer?.privateTerms
  const expected = request?.source ?? (offer && offer.purchase.items[offer.slot]!.source)
  const key = session?.role === 'musician' ? session : null

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    setApproved(false)
    try {
      await work()
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  async function sign(values: FormData) {
    if (!file || !key || !source || !approved) {
      throw new Error('Review the recording and unlock a musician key first.')
    }
    const value = (name: string) => String(values.get(name) ?? '')
    const acceptBefore = utcInputToUnixSeconds(deadlineInput)
    if (request && !acceptBefore) {
      throw new Error('Choose a valid UTC deadline.')
    }
    const response = request
      ? await createQuote(
          request,
          {
            flags,
            price: parseXlm(value('price')).toString(),
            payee: value('payee'),
            acceptBefore,
            agreement: value('agreement'),
          },
          source,
          key,
        )
      : await signConsent(offer!, source, key)
    const kind = request ? 'quote' : 'consent'
    savePrivate(parts[file.slot] + '-' + kind, response)
    setStatus('Signed ' + kind + ' downloaded.')
  }

  const matched = Boolean(source && expected && source.digest === expected)

  return (
    <section className="fc-band" aria-label="Musician approval">
      <GridTick className="fc-tick-bl" />
      <GridTick className="fc-tick-br" />
      <div className="section-top">
        <div>
          <h2 className="flex items-center gap-2">
            {file && <Instrument index={file.slot} />}
            Musician approval
          </h2>
          <p className="section-lead">Verify recording and terms before signing.</p>
        </div>
        {file && (
          <StatusBadge tone="info">
            {parts[file.slot]} · {offer ? 'Final consent' : 'Preliminary quote'}
          </StatusBadge>
        )}
      </div>

      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          void run(() => sign(values))
        }}
      >
        <fieldset disabled={busy} className="fieldset-reset">
          <div className="fc-console">
            <div className="console-masters">
              <div className="master-slot">
                <div className="master-slot-head">
                  <div className="master-slot-info">
                    <span className="master-slot-title">Request or offer</span>
                    <span className="master-slot-file">{fileName || 'request.json / offer.json'}</span>
                  </div>
                  <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                    <input
                      type="file"
                      accept=".json"
                      className="sr-only-file"
                      onChange={(event) => {
                        const input = event.target.files?.[0]
                        if (!input) return
                        setFile(undefined)
                        setFileName(input.name)
                        setFlags(0)
                        void run(async () => setFile(identify(await readFile(input))))
                      }}
                    />
                    <IconFile size={13} />
                    <span>{fileName ? 'Replace' : 'Browse'}</span>
                  </label>
                </div>
              </div>

              <div className="master-slot">
                <div className="master-slot-head">
                  <div className="master-slot-info">
                    <span className="master-slot-title">Your source WAV</span>
                    <span className="master-slot-file">{sourceName || 'Mono 48 kHz WAV'}</span>
                  </div>
                  <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                    <input
                      type="file"
                      accept=".wav"
                      className="sr-only-file"
                      onChange={(event) => {
                        const input = event.target.files?.[0]
                        if (!input) return
                        setSource(undefined)
                        setSourceName(input.name)
                        void run(async () => {
                          const { digest, frames, hasMetadata } = await importMonoFile(input)
                          if (hasMetadata) setSourceName(input.name + ' · Extra WAV metadata ignored')
                          setSource({ digest, frames })
                        })
                      }}
                    />
                    <IconUpload size={13} />
                    <span>{sourceName ? 'Replace' : 'Browse'}</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {source && (
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <span className="sp-field-hint">Recording</span>
              <Fingerprint label="Selected recording SHA-256" value={source.digest} />
              <span className="sp-mono">({(source.frames / 48000).toFixed(2)} s)</span>
            </div>
          )}

          {file && context && terms && (
            <div className="flex flex-col gap-4 mt-4">
              {source && (
                <div role="status" className={matched ? 'sp-alert sp-alert-pass' : 'sp-alert sp-alert-fail'}>
                  {matched ? 'Recording matches.' : 'Recording mismatch.'}
                </div>
              )}

              <div className="sp-card-subtle">
                <h3>
                  {parts[file.slot]} · {offer ? 'Final consent' : 'Preliminary quote'}
                </h3>
                <dl className="kv-grid mt-3">
                  <dt>Expected recording</dt>
                  <dd><Fingerprint label="Expected recording" value={expected ?? ''} /></dd>
                  <dt>Stellar testnet</dt>
                  <dd><Fingerprint label="Network ID" value={context.networkId} /></dd>
                  <dt>Checkout contract</dt>
                  <dd><Fingerprint label="Checkout contract" value={context.checkout} /></dd>
                  <dt>Payer</dt>
                  <dd><Fingerprint label="Payer G account" value={context.payer} /></dd>
                  <dt>Order</dt>
                  <dd><Fingerprint label="Order ID" value={context.orderId} /></dd>
                  <dt>Campaign</dt>
                  <dd><Fingerprint label="Campaign ID" value={terms.campaignId} /></dd>
                  <dt>Recipient</dt>
                  <dd><Fingerprint label="Recipient ID" value={terms.recipientId} /></dd>
                  <dt>Editor</dt>
                  <dd><Fingerprint label="Editor key" value={terms.editor} /></dd>
                  <dt>Use period (UTC)</dt>
                  <dd>{formatUtcSeconds(terms.validFrom)} to {formatUtcSeconds(terms.validUntil)}</dd>
                </dl>
              </div>

              <Arrangement recipe={terms.initialRecipe} />

              {request && (
                <fieldset className="sp-card fieldset-reset" onChange={() => setApproved(false)}>
                  <h3 className="mb-3">Your quote</h3>
                  <div className="grid-2">
                    <label className="sp-field">
                      Price in XLM
                      <input name="price" className="sp-input sp-input-mono" inputMode="decimal" placeholder="2" required />
                    </label>
                    <label className="sp-field">
                      Accept before (UTC)
                      <input
                        type="datetime-local"
                        step="1"
                        className="sp-input"
                        required
                        value={deadlineInput}
                        onChange={(e) => {
                          setDeadlineInput(e.target.value)
                          setApproved(false)
                        }}
                      />
                    </label>
                  </div>

                  <label className="sp-field mt-3">
                    Payout address (G...)
                    <input name="payee" className="sp-input sp-input-mono" placeholder="G..." required />
                  </label>

                  <div className="mt-3">
                    <span className="sp-field">Permissions</span>
                    <div className="rights-grid mt-2">
                      {rights.map(([title, desc], i) => (
                        <label key={title} className="right-toggle">
                          <input
                            type="checkbox"
                            checked={!!(flags & (1 << i))}
                            onChange={() => setFlags(flags ^ (1 << i))}
                          />
                          <div>
                            <strong>{title}</strong>
                            <span>{desc}</span>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>

                  <label className="sp-field mt-3">
                    Agreement
                    <textarea name="agreement" className="sp-textarea" required maxLength={16384} />
                  </label>
                </fieldset>
              )}

              {offer && (
                <div className="sp-card">
                  <div className="section-head">
                    <h4>Order summary</h4>
                    <Fingerprint label="Order digest" value={hex(offerDigest(offer, 0))} />
                  </div>
                  <div className="overflow-x-auto mt-2">
                    <table className="sp-table">
                      <thead>
                        <tr>
                          <th>Part</th>
                          <th>Musician</th>
                          <th>Payout</th>
                          <th className="col-num">Price</th>
                          <th>Expires</th>
                        </tr>
                      </thead>
                      <tbody>
                        {offer.purchase.items.map((item) => (
                          <tr key={item.slot}>
                            <td><strong className="capitalize">{parts[item.slot]}</strong></td>
                            <td><Fingerprint label={`${parts[item.slot]} key`} value={item.musician} /></td>
                            <td><Fingerprint label={`${parts[item.slot]} payout`} value={item.payee} /></td>
                            <td className="sp-mono col-num">{formatXlm(item.price)} XLM</td>
                            <td>{formatUtcSeconds(item.acceptBefore)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <h4 className="mt-4">Your agreement</h4>
                  <pre className="agreement-pre mt-2">{offer.privateTerms.agreement}</pre>
                  <div className="rights-summary mt-2">
                    {rights.map(([title], i) => (
                      <StatusBadge key={title} tone={offer.privateTerms.flags & (1 << i) ? 'pass' : 'neutral'}>
                        {title}: {offer.privateTerms.flags & (1 << i) ? 'Yes' : 'No'}
                      </StatusBadge>
                    ))}
                  </div>
                </div>
              )}

              <div className="sp-card-subtle">
                <label className="consent-check">
                  <input
                    type="checkbox"
                    checked={approved}
                    onChange={(event) => setApproved(event.target.checked)}
                  />
                  <span>I approve this {offer ? 'entire order and my agreement' : 'recording, price and terms'}.</span>
                </label>
                <div className="mt-3">
                  <button
                    type="submit"
                    className="fc-btn fc-btn-primary"
                    disabled={!approved || !key || !matched}
                  >
                    {offer ? 'Sign consent' : 'Sign quote'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </fieldset>
      </form>

      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="sp-alert sp-alert-pass mt-3">
          {status}
        </p>
      )}
    </section>
  )
}
