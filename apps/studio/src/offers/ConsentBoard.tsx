import { useEffect, useState } from 'react'
import type { Context, Policy, Purchase, Terms } from '@stemproof/stellar'
import { formatXlm } from '../orders/money'
import { acceptConsent, makeOffer, signedPurchase, type Consent } from './exchange'
import { freeze } from './freeze'
import { type CommonTerms, type Quote, type RequestFile, type Source, importQuote } from './quote'
import { revise, type Round as Frozen } from './revise'
import { contextOf, encode, now, parts, read, readFile, reason, savePrivate, slotIndex } from './wire'

// Persist inputs only. Recompute the digest and verify every signature on reopen.
export type Round = { quotes: (Quote | null)[]; frozen: boolean; consents: (Consent | null)[] }
type Props = {
  context: Context
  terms: CommonTerms
  sources: Source[]
  policy: Policy
  locked: boolean
  initialRound?: Round | undefined
  onChange?: (round: Round) => void
  onReady: (purchase: Purchase, privateTerms: Terms[]) => void
}
function request(p: Props, slot: number): RequestFile {
  return {
    schema: 'stemproof/request/1',
    ...contextOf(p.context),
    slot,
    source: p.sources[slot]!.digest,
    terms: p.terms,
  }
}
function validate(p: Props, saved: Round, time: number) {
  if (saved.quotes.length !== 3 || saved.consents.length !== 3) throw new Error('Invalid saved consent round.')
  const quotes = saved.quotes.map(
    (q, i) => q && importQuote(encode(q), request(p, i), p.policy, p.sources[i]!, time),
  )
  if (!saved.frozen) return { quotes, frozen: null }
  let frozen = freeze(
    quotes.filter((q) => q !== null),
    p.context,
    p.terms,
    p.sources,
    p.policy,
    time,
  )
  for (const consent of saved.consents) if (consent) frozen = acceptConsent(frozen, encode(consent), time)
  return { quotes, frozen }
}
function restore(p: Props) {
  if (p.initialRound) {
    // Expired entries are displayed for replacement. Never accept them for checkout.
    try {
      return { ...validate(p, p.initialRound, 0), error: '' }
    } catch {
      return {
        quotes: [null, null, null],
        frozen: null,
        error: 'Saved approvals no longer match. Import current quotes.',
      }
    }
  }
  return { quotes: [null, null, null], frozen: null, error: '' }
}

export function ConsentBoard(p: Props) {
  const [initial] = useState(() => restore(p))
  const [quotes, setQuotes] = useState(initial.quotes)
  const [frozen, setFrozen] = useState(initial.frozen)
  const [error, setError] = useState(initial.error)
  const [issues, setIssues] = useState<Record<number, string>>({})
  const [replacement, setReplacement] = useState<Quote>()
  const [busy, setBusy] = useState(false)
  const [time, setTime] = useState(now)
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const expired = (quote: Quote) => BigInt(quote.item.acceptBefore) <= BigInt(time)
  const valid = quotes.every((q) => q && !expired(q))
  function update(list: (Quote | null)[], next: Frozen | null) {
    if (p.locked) throw new Error('Checkout in progress.')
    setQuotes(list)
    setFrozen(next)
    p.onChange?.({ quotes: list, frozen: !!next, consents: next?.consents ?? [null, null, null] })
    setIssues({})
    setError('')
    setReplacement(undefined)
  }
  function add(quote: Quote, replace = false) {
    const slot = quote.item.slot
    const prior = quotes[slot]
    if (prior && prior.quoteSignature !== quote.quoteSignature && !replace) {
      setReplacement(quote)
      return
    }
    const list = [...quotes]
    list[slot] = quote
    const next =
      frozen &&
      revise(
        frozen,
        list.filter((q) => q !== null),
        replace,
        p.locked,
      )
    update(list, next)
    if (frozen && !next) setIssues({ 0: 'Stale', 1: 'Stale', 2: 'Stale' })
  }
  async function upload(input: HTMLInputElement, kind: 'quote' | 'consent') {
    const file = input.files?.[0]
    if (!file || p.locked || busy) return
    input.value = ''
    setBusy(true)
    setError('')
    let slot: number | undefined
    try {
      const raw = await readFile(file)
      if (!input.isConnected) return
      const header = read(raw) as { slot: number; item: { slot: number } }
      slot = slotIndex(kind === 'quote' ? header.item.slot : header.slot)
      if (kind === 'quote') add(importQuote(raw, request(p, slot), p.policy, p.sources[slot]!))
      else if (frozen) update(quotes, acceptConsent(frozen, raw))
    } catch (e) {
      const message = reason(e)
      setError(message)
      if (slot !== undefined)
        setIssues({ ...issues, [slot]: message.startsWith('Stale') ? 'Stale' : 'Invalid file' })
    } finally {
      setBusy(false)
    }
  }
  function act(action: () => void) {
    try {
      action()
    } catch (e) {
      setError(reason(e))
    }
  }
  function proceed() {
    if (!frozen) return
    const checked = validate(p, { quotes, frozen: true, consents: frozen.consents }, now()).frozen!
    p.onReady(
      signedPurchase(checked),
      checked.quotes.map((q) => q.privateTerms),
    )
  }
  return (
    <section>
      <h3>Contributor approvals</h3>
      <p>
        Share each request privately with the matching recording. Freeze all three quotes together before
        requesting final signatures.
      </p>
      {error && <p role="alert">{error}</p>}
      {replacement && (
        <fieldset disabled={p.locked}>
          <legend>
            New {parts[replacement.item.slot]} quote · {formatXlm(replacement.item.price)} XLM
          </legend>
          <p>
            {replacement.item.musician} · {replacement.item.payee}
          </p>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{replacement.privateTerms.agreement}</pre>
          <p>Replacing this quote clears every consent. Send three new offers after freezing again.</p>
          <button type="button" onClick={() => act(() => add(replacement, true))}>
            Replace quote
          </button>
          <button type="button" onClick={() => setReplacement(undefined)}>
            Keep existing
          </button>
        </fieldset>
      )}
      <fieldset disabled={p.locked || busy || !!replacement}>
        {parts.map((part, slot) => {
          const q = quotes[slot]
          const status = !q
            ? 'Awaiting quote'
            : expired(q)
              ? 'Expired'
              : frozen?.consents[slot]
                ? 'Signed'
                : frozen
                  ? 'Awaiting consent'
                  : 'Quoted'
          return (
            <section key={part}>
              <h4>
                {part} · {status} {issues[slot] && '· ' + issues[slot]}
              </h4>
              {q && (
                <details>
                  <summary>
                    {p.policy.signers.find((s) => s.publicKey === q.item.musician)?.displayLabel} ·{' '}
                    {formatXlm(q.item.price)} XLM
                  </summary>
                  <p>
                    Pay {q.item.payee} before {q.item.acceptBefore} (Unix seconds)
                  </p>
                  <p>Recording · {q.item.source}</p>
                  <p>Musician · {q.item.musician}</p>
                  <pre style={{ whiteSpace: 'pre-wrap' }}>{q.privateTerms.agreement}</pre>
                </details>
              )}
              <button type="button" onClick={() => act(() => savePrivate(part + '-request', request(p, slot)))}>
                Download {part} request
              </button>
              {frozen && (
                <button
                  type="button"
                  disabled={!valid}
                  onClick={() => act(() => savePrivate(part + '-offer', makeOffer(frozen, slot)))}
                >
                  Download {part} offer
                </button>
              )}
            </section>
          )
        })}
        <label>
          Import quote{' '}
          <input type="file" accept=".json" onChange={(event) => void upload(event.target, 'quote')} />
        </label>
        {!frozen ? (
          <button
            type="button"
            disabled={!valid}
            onClick={() =>
              act(() =>
                update(
                  quotes,
                  freeze(
                    quotes.filter((q) => q !== null),
                    p.context,
                    p.terms,
                    p.sources,
                    p.policy,
                  ),
                ),
              )
            }
          >
            Freeze order
          </button>
        ) : (
          <>
            <p>Order digest · {frozen.digest}</p>
            <label>
              Import consent{' '}
              <input
                type="file"
                accept=".json"
                disabled={!valid}
                onChange={(event) => void upload(event.target, 'consent')}
              />
            </label>
            <button
              type="button"
              disabled={!valid || !frozen.consents.every(Boolean)}
              onClick={() => act(proceed)}
            >
              Review checkout
            </button>
          </>
        )}
      </fieldset>
    </section>
  )
}
