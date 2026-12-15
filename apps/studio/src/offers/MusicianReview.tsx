import { useState } from 'react'
import type { KeySession } from '../keys/session'
import { importMonoFile } from '../media/import'
import { formatXlm, parseXlm } from '../orders/money'
import { offerDigest, parseOffer, type Offer } from './exchange'
import { createQuote, parseRequest, type RequestFile, type Source } from './quote'
import { signConsent } from './sign'
import { hex, parts, read, readFile, reason, savePrivate, unhex } from './wire'

const rights = [
  'Finished distribution',
  'Recipient source handoff',
  'Trim',
  'Entrance offset',
  'Gain',
  'Mute',
  'Recut',
  'Human review required',
]
export function Arrangement({ recipe }: { recipe: string | null }) {
  if (recipe === null) return <p>Flexible arrangement within the agreed permissions.</p>
  const data = new DataView(unhex(recipe, 57).buffer)
  const frames = data.getUint32(2)
  return (
    <section>
      <h4>
        Fixed original · {frames} frames ({frames / 48000} s)
      </h4>
      <p>Each musician must approve this arrangement. Changes require new quotes and all three signatures.</p>
      <ul>
        {parts.map((part, i) => {
          const pos = 6 + i * 17
          return (
            <li key={part}>
              {part} · frames [{data.getUint32(pos)}, {data.getUint32(pos + 4)}) · entrance{' '}
              {data.getUint32(pos + 8)} · gain {data.getUint32(pos + 12)}/65536 ·{' '}
              {data.getUint8(pos + 16) ? 'muted' : 'unmuted'}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
function identify(raw: string) {
  return (read(raw) as { schema: string }).schema === 'stemproof/request/1' ? parseRequest(raw) : parseOffer(raw)
}

export function MusicianReview({ session }: { session: KeySession | null }) {
  const [file, setFile] = useState<RequestFile | Offer>()
  const [source, setSource] = useState<Source>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [flags, setFlags] = useState(0)
  const [approved, setApproved] = useState(false)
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
    if (!file || !key || !source || !approved)
      throw new Error('Review the recording and unlock a musician key first.')
    const value = (name: string) => String(values.get(name) ?? '')
    const response = request
      ? await createQuote(
          request,
          {
            flags,
            price: parseXlm(value('price')).toString(),
            payee: value('payee'),
            acceptBefore: value('acceptBefore'),
            agreement: value('agreement'),
          },
          source,
          key,
        )
      : await signConsent(offer!, source, key)
    const kind = request ? 'quote' : 'consent'
    savePrivate(parts[file.slot] + '-' + kind, response)
    setStatus('Signed ' + kind + ' downloaded. Return this sensitive file privately.')
  }
  return (
    <section>
      <h2>Musician approval</h2>
      <p>
        Verify your recording and the project details independently. A quote proposes terms. Only final consent
        authorizes the complete order.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          void run(() => sign(values))
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Request or offer{' '}
            <input
              type="file"
              accept=".json"
              onChange={(event) => {
                const input = event.target.files?.[0]
                if (!input) return
                setFile(undefined)
                setFlags(0)
                void run(async () => setFile(identify(await readFile(input))))
              }}
            />
          </label>
          <label>
            Your source WAV{' '}
            <input
              type="file"
              accept=".wav"
              onChange={(event) => {
                const input = event.target.files?.[0]
                if (!input) return
                setSource(undefined)
                void run(async () => {
                  const { digest, frames } = await importMonoFile(input)
                  setSource({ digest, frames })
                })
              }}
            />
          </label>
          {source && <p>Selected recording · {source.digest}</p>}
          {file && context && terms && (
            <>
              <h3>
                {parts[file.slot]} · {offer ? 'Final consent' : 'Preliminary quote'}
              </h3>
              <p>Expected recording · {expected}</p>
              {source && (
                <p role="status">
                  {expected === source.digest
                    ? 'Recording matches.'
                    : 'Recording mismatch. Choose the requested original.'}
                </p>
              )}
              <dl>
                <dt>Stellar testnet</dt>
                <dd>{context.networkId}</dd>
                <dt>Checkout</dt>
                <dd>{context.checkout}</dd>
                <dt>Native XLM</dt>
                <dd>{context.nativeSac}</dd>
                <dt>Payer</dt>
                <dd>{context.payer}</dd>
                <dt>Order</dt>
                <dd>{context.orderId}</dd>
                <dt>Advertising campaign</dt>
                <dd>{terms.campaignId}</dd>
                <dt>Recipient</dt>
                <dd>{terms.recipientId}</dd>
                <dt>Editor key</dt>
                <dd>{terms.editor}</dd>
                <dt>Use period in Unix seconds</dt>
                <dd>
                  {terms.validFrom} through {terms.validUntil} (exclusive)
                </dd>
              </dl>
              <Arrangement recipe={terms.initialRecipe} />
              {request && (
                <fieldset onChange={() => setApproved(false)}>
                  <legend>Your quote</legend>
                  <label>
                    Price in XLM <input name="price" inputMode="decimal" required />
                  </label>
                  <label>
                    Payout address <input name="payee" required />
                  </label>
                  <label>
                    Accept before (Unix seconds) <input name="acceptBefore" inputMode="numeric" required />
                  </label>
                  {rights.map((right, i) => (
                    <label key={right}>
                      <input
                        type="checkbox"
                        checked={!!(flags & (1 << i))}
                        onChange={() => setFlags(flags ^ (1 << i))}
                      />
                      {right}
                    </label>
                  ))}
                  <label>
                    Agreement <textarea name="agreement" required maxLength={16384} />
                  </label>
                </fieldset>
              )}
              {offer && (
                <>
                  <h4>Public order</h4>
                  <p>Order digest · {hex(offerDigest(offer, 0))}</p>
                  {offer.purchase.items.map((item) => (
                    <section key={item.slot}>
                      <h4>
                        {parts[item.slot]} · {formatXlm(item.price)} XLM
                      </h4>
                      <dl>
                        <dt>Musician</dt>
                        <dd>{item.musician}</dd>
                        <dt>Payout</dt>
                        <dd>{item.payee}</dd>
                        <dt>Recording</dt>
                        <dd>{item.source}</dd>
                        <dt>Terms digest</dt>
                        <dd>{item.terms}</dd>
                        <dt>Accept before (Unix seconds)</dt>
                        <dd>{item.acceptBefore}</dd>
                      </dl>
                    </section>
                  ))}
                  <h4>Your agreement</h4>
                  <pre style={{ whiteSpace: 'pre-wrap' }}>{offer.privateTerms.agreement}</pre>
                  <ul>
                    {rights.map((right, i) => (
                      <li key={right}>
                        {right} · {offer.privateTerms.flags & (1 << i) ? 'yes' : 'no'}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {key ? <p>Signing as {key.publicKey}</p> : <p>Unlock a musician key to continue.</p>}
              <label>
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(event) => setApproved(event.target.checked)}
                />
                I approve this {offer ? 'entire order and my agreement' : 'recording, price and terms'}.
              </label>
              <button type="submit" disabled={!approved || !key || source?.digest !== expected}>
                {offer ? 'Sign consent' : 'Sign quote'}
              </button>
            </>
          )}
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  )
}
