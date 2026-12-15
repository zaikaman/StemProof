import {
  checkAssignment,
  musicianAccount,
  pendingAssignments,
  requireAssignments,
} from '../orders/assignments'
import { monoWav } from '@stemproof/generated/stemproof.js'
import { destination } from './links'
import { rights } from './permissions'
import { MessageCopy } from '@stemproof/ui'
import { introduce } from './invitation'
import type { People } from '../orders/project'
import { useContext, lazy, Suspense } from 'react'
import { projectScope } from '@stemproof/ui'
const Inbox = lazy(() => import('../Inbox'))
import { ShareContext } from '../shareContext'
import { useEffect, useState } from 'react'
import {
  Dialog,
  Fingerprint,
  IconDownload,
  IconInfo,
  IconUpload,
  IconX,
  Instrument,
  StatusBadge,
  formatCountdown,
  formatUtcSeconds,
} from '@stemproof/ui'
import type { Context, Policy, Purchase, Terms } from '@stemproof/stellar'
import { formatXlm } from '../orders/money'
import { acceptConsent, makeOffer, signedPurchase, type Consent } from './exchange'
import { freeze } from './freeze'
import { type CommonTerms, type Quote, type RequestFile, type Source, importQuote } from './quote'
import { revise, type Round as Frozen } from './revise'
import { contextOf, bytes, encode, now, parts, read, readFile, reason, savePrivate, slotIndex } from './wire'

// Persist inputs only. Recompute the digest and verify every signature on reopen.
export type Round = { quotes: (Quote | null)[]; frozen: boolean; consents: (Consent | null)[] }
type Props = {
  brief?: import('./brief').CampaignBrief | undefined
  people?: People | undefined
  title?: string
  context: Context
  terms: CommonTerms
  sources: (Source & { pcm?: Uint8Array })[]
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

function assigned(p: Props, quote: Quote) {
  checkAssignment(p.policy, p.people, quote.item.slot, quote.item.musician)
  return quote
}
function validate(p: Props, saved: Round, time: number) {
  if (saved.quotes.length !== 3 || saved.consents.length !== 3) {
    throw new Error('Invalid saved consent round.')
  }
  const quotes = saved.quotes.map(
    (q, i) => q && assigned(p, importQuote(encode(q), request(p, i), p.policy, p.sources[i]!, time)),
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
  const share = useContext(ShareContext)
  const [initial] = useState(() => restore(p))
  const [quotes, setQuotes] = useState(initial.quotes)
  const [frozen, setFrozen] = useState(initial.frozen)
  const [error, setError] = useState(initial.error)
  const [issues, setIssues] = useState<Record<number, string>>({})
  const [replacement, setReplacement] = useState<Quote>()
  const [busy, setBusy] = useState(false)
  const [time, setTime] = useState(now)
  const [quoteModalSlot, setQuoteModalSlot] = useState<number | null>(null)
  const [helpSlot, setHelpSlot] = useState<number | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const expired = (quote: Quote) => BigInt(quote.item.acceptBefore) <= BigInt(time)
  const valid = quotes.every((q) => q && !expired(q))
  const quotedCount = quotes.filter((q) => q && !expired(q)).length
  const consentCount = frozen ? frozen.consents.filter(Boolean).length : 0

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

  async function uploadFile(file: File | undefined, kind: 'quote' | 'consent') {
    if (!file || p.locked || busy) return
    setBusy(true)
    setError('')
    let slot: number | undefined
    try {
      const raw = await readFile(file)
      const header = read(raw) as { slot: number; item: { slot: number } }
      if ((header as { schema?: string })?.schema !== 'stemproof/' + kind + '/1')
        throw Error('Choose the signed ' + kind + ' file returned by the musician.')
      slot = slotIndex(kind === 'quote' ? header.item?.slot : header.slot)
      if (kind === 'quote') add(assigned(p, importQuote(raw, request(p, slot), p.policy, p.sources[slot]!)))
      else if (frozen) update(quotes, acceptConsent(frozen, raw))
      else throw Error('Confirm agreed terms first. Earlier consents cannot authorize a revised order.')
    } catch (e) {
      const message = reason(e)
      setError(message)
      if (slot !== undefined) {
        setIssues({ ...issues, [slot]: message.startsWith('Stale') ? 'Stale' : 'Invalid file' })
      }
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

  if (pendingAssignments(p.policy, p.people).length)
    return (
      <p role="alert" className="sp-alert sp-alert-fail">
        Review all three musician assignments before sending requests.
      </p>
    )
  return (
    <section className="consent-board">
      <div className="section-head">
        <h3>Contributor approvals</h3>
        <div className="round-pills">
          <StatusBadge tone={quotedCount === 3 ? 'pass' : 'info'}>Quotes {quotedCount}/3</StatusBadge>
          <StatusBadge tone={consentCount === 3 ? 'pass' : frozen ? 'info' : 'neutral'}>
            Consents {consentCount}/3
          </StatusBadge>
        </div>
      </div>

      <p className="room-note">
        {frozen
          ? 'Send each musician their own final offer. Import the three signed consents before checkout.'
          : 'Send each musician their own request privately with the message below. Import each signed quote here. Check the signer against your reviewed roster.'}
      </p>
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}

      {share && projectScope() && (
        <Suspense fallback={null}>
          <Inbox
            disabled={busy || p.locked || !!replacement}
            review={async (file, kind) => {
              if (kind !== 'brief') await uploadFile(file, kind)
            }}
          />
        </Suspense>
      )}
      {replacement && (
        <fieldset disabled={p.locked} className="sp-card sp-alert-warn mt-3">
          <strong>
            New {parts[replacement.item.slot]} quote · {formatXlm(replacement.item.price)} XLM
          </strong>
          <p className="sp-field-hint mt-1">
            Musician <Fingerprint label="Musician key" value={replacement.item.musician} /> · Payee{' '}
            <Fingerprint label="Payee address" value={replacement.item.payee} />
          </p>
          <pre className="agreement-pre mt-2">{replacement.privateTerms.agreement}</pre>
          <p className="sp-field-hint mt-2">
            Replacing clears approvals. Confirm the updated terms and send new offers.
          </p>
          <div className="flex gap-2 mt-3 flex-wrap">
            <button
              type="button"
              className="fc-btn fc-btn-primary fc-btn-sm"
              onClick={() => act(() => add(replacement, true))}
            >
              Replace quote
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => setReplacement(undefined)}
            >
              Keep existing
            </button>
          </div>
        </fieldset>
      )}

      <fieldset disabled={p.locked || busy || !!replacement} className="fieldset-reset mt-3">
        <div className="fc-console">
          <div className="stems-console-grid">
            {parts.map((part, slot) => {
              const invited = p.people?.musicians[slot]?.name
              const selected = musicianAccount(p.policy, p.people?.musicians[slot]?.signer)
              const envelope = () => {
                requireAssignments(p.policy, p.people)
                return introduce(
                  frozen ? makeOffer(frozen, slot) : request(p, slot),
                  p.title,
                  p.people,
                  p.brief,
                  selected ?? null,
                )
              }
              const q = quotes[slot]
              const isExpired = q ? expired(q) : false
              const status = !q
                ? 'Awaiting quote'
                : isExpired
                  ? 'Expired'
                  : frozen?.consents[slot]
                    ? 'Signed'
                    : frozen
                      ? 'Awaiting consent'
                      : 'Quoted'
              const tone =
                status === 'Signed'
                  ? 'pass'
                  : status === 'Expired' || issues[slot]
                    ? 'fail'
                    : status === 'Quoted' || status === 'Awaiting consent'
                      ? 'info'
                      : 'neutral'
              const countdown = q ? formatCountdown(q.item.acceptBefore, time) : null

              return (
                <div
                  key={part}
                  className="stem-console-cell contributor-cell"
                  role="group"
                  aria-label={part + ' · ' + status}
                >
                  <div className="contributor-card-head">
                    <h4 className="capitalize flex items-center gap-2">
                      <Instrument index={slot} />
                      <span>
                        {part}
                        {invited && (
                          <>
                            {' '}
                            · <bdi className="normal-case">{invited}</bdi>
                          </>
                        )}
                      </span>
                      {issues[slot] ? ` · ${issues[slot]}` : ''}
                    </h4>
                    <StatusBadge tone={tone}>{status}</StatusBadge>
                  </div>

                  <div className="signer-line">
                    {selected ? (
                      <>
                        <span>Selected signer</span>
                        <strong>
                          <bdi>{selected.displayLabel}</bdi>
                        </strong>
                        <Fingerprint label={part + ' selected signing key'} value={selected.publicKey} />
                      </>
                    ) : (
                      <>
                        <strong>Open to roster</strong>
                        <span>Any eligible musician can quote.</span>
                      </>
                    )}
                  </div>
                  {q && (
                    <div className="contributor-card-body">
                      <div className="contributor-price sp-mono">{formatXlm(q.item.price)} XLM</div>
                      <div className="sp-field-hint">
                        Signed by{' '}
                        {p.policy.signers.find((s) => s.publicKey === q.item.musician)?.displayLabel ??
                          'Unknown signer'}
                      </div>
                      {countdown && (
                        <div className={countdown.expired ? 'deadline-text expired' : 'deadline-text'}>
                          {countdown.label} ({formatUtcSeconds(q.item.acceptBefore)})
                        </div>
                      )}
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm mt-2"
                        onClick={() => setQuoteModalSlot(slot)}
                      >
                        <IconInfo size={13} />
                        <span>Quote details</span>
                      </button>
                    </div>
                  )}

                  <div className="contributor-actions">
                    {!frozen && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => act(() => savePrivate(part + '-request', envelope()))}
                      >
                        <IconDownload size={13} />
                        <span>Download {part} request</span>
                      </button>
                    )}
                    {share && !frozen && p.sources[slot]?.pcm && (
                      <button
                        type="button"
                        className="sp-link-btn"
                        onClick={() => {
                          if (
                            confirm(
                              'Share up to five seconds of this part? Confirm permission first. The recipient can keep a copy.',
                            )
                          )
                            share({
                              kind: 'preview',
                              part,
                              read: () => monoWav(p.sources[slot]!.pcm!.slice(0, 48000 * 2 * 5)),
                            })
                        }}
                      >
                        Share audio preview
                      </button>
                    )}
                    {share && !frozen && (
                      <button
                        type="button"
                        className="sp-link-btn"
                        onClick={() => share({ kind: 'request', part, read: () => bytes(envelope()) })}
                      >
                        Share request
                      </button>
                    )}
                    <MessageCopy
                      label="Copy message"
                      text={
                        'Hi ' +
                        (invited || 'there') +
                        ', please open ' +
                        destination('contributor') +
                        ' with the attached ' +
                        part +
                        ' ' +
                        (frozen ? 'offer' : 'request') +
                        ' for ' +
                        (p.title || 'our campaign') +
                        ' and your original WAV. ' +
                        (frozen
                          ? 'Review the complete offer and return your signed consent privately.'
                          : 'Send back your signed quote privately. You can review the final terms separately.')
                      }
                    />
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => setHelpSlot(slot)}
                    >
                      <IconInfo size={13} />
                      <span>Instructions for {part}</span>
                    </button>
                    {frozen && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        disabled={!valid}
                        onClick={() => act(() => savePrivate(part + '-offer', envelope()))}
                      >
                        <IconDownload size={13} />
                        <span>Download {part} offer</span>
                      </button>
                    )}
                    {share && frozen && valid && (
                      <button
                        type="button"
                        className="sp-link-btn"
                        onClick={() => share({ kind: 'offer', part, read: () => bytes(envelope()) })}
                      >
                        Share offer
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="console-footer-bar">
            <label
              className="fc-btn fc-btn-secondary fc-btn-sm relative"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files[0]
                if (f) void uploadFile(f, 'quote')
              }}
            >
              <input
                type="file"
                accept=".json"
                className="sr-only-file"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  void uploadFile(file, 'quote')
                }}
              />
              <IconUpload size={13} />
              <span>Review returned quote</span>
            </label>

            {!frozen ? (
              <button
                type="button"
                className="fc-btn fc-btn-primary"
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
                Confirm agreed terms
              </button>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <Fingerprint label="Frozen order digest" value={frozen.digest} />
                <label
                  className="fc-btn fc-btn-secondary fc-btn-sm relative"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    const f = e.dataTransfer.files[0]
                    if (f && valid) void uploadFile(f, 'consent')
                  }}
                >
                  <input
                    type="file"
                    accept=".json"
                    disabled={!valid}
                    className="sr-only-file"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      void uploadFile(file, 'consent')
                    }}
                  />
                  <IconUpload size={13} />
                  <span>Add signed consent</span>
                </label>
                <button
                  type="button"
                  className="fc-btn fc-btn-primary"
                  disabled={!valid || !frozen.consents.every(Boolean)}
                  onClick={() => act(proceed)}
                >
                  Review checkout
                </button>
              </div>
            )}
          </div>
        </div>
      </fieldset>

      {quoteModalSlot !== null && quotes[quoteModalSlot] && (
        <Dialog.Root open onOpenChange={(o) => !o && setQuoteModalSlot(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector" aria-label="Quote details">
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title className="capitalize">{parts[quoteModalSlot]} quote details</Dialog.Title>
                  <Dialog.Description>
                    {formatXlm(quotes[quoteModalSlot]!.item.price)} XLM
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <div className="kv-compact mt-4">
                <div>
                  <span>Payout</span>
                  <Fingerprint
                    label={`${parts[quoteModalSlot]} payee`}
                    value={quotes[quoteModalSlot]!.item.payee}
                  />
                </div>
                <div>
                  <span>Recording</span>
                  <Fingerprint
                    label={`${parts[quoteModalSlot]} recording`}
                    value={quotes[quoteModalSlot]!.item.source}
                  />
                </div>
                <div>
                  <span>Musician</span>
                  <Fingerprint
                    label={`${parts[quoteModalSlot]} musician`}
                    value={quotes[quoteModalSlot]!.item.musician}
                  />
                </div>
              </div>
              <ul className="sp-field-hint mt-3">
                {rights.map(([name], i) => (
                  <li key={name}>
                    {name} · {quotes[quoteModalSlot]!.privateTerms.flags & (1 << i) ? 'Yes' : 'No'}
                  </li>
                ))}
              </ul>
              <pre className="agreement-pre mt-3">{quotes[quoteModalSlot]!.privateTerms.agreement}</pre>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {helpSlot !== null && (
        <Dialog.Root open onOpenChange={(o) => !o && setHelpSlot(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector" aria-label={`Instructions for ${parts[helpSlot]}`}>
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title>Instructions for {parts[helpSlot]}</Dialog.Title>
                  <Dialog.Description>Steps to share with this contributor.</Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <p className="room-note mt-3">
                Open Requests and select the {parts[helpSlot]} request and your original WAV. Confirm your
                price, permissions and payout address. Return the signed quote privately. Check the final offer
                separately before signing consent. Keep your key private.
              </p>
              <div className="sp-modal-footer">
                <span />
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                    Done
                  </button>
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  )
}
