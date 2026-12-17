import { readBrief, type CampaignBrief } from './brief'
import { PayoutHelp, Steps } from './Setup'
import { validPayout } from '@stemproof/generated/stemproof.js'
import { decodeArrangement } from '../timeline/recipe'
import { UNITY } from '../timeline/units'
import { duration, percent } from '../timeline/units'
import { openInvitation, type Introduction, type SelectedAccount } from './invitation'
import { MessageCopy, recordAction } from '@stemproof/ui'
import { useContext, useEffect } from 'react'
import { addresses, ShareContext } from '../shareContext'
import { useState } from 'react'
import {
  Dialog,
  Fingerprint,
  GridTick,
  IconArrowRight,
  IconFile,
  IconInfo,
  IconKey,
  IconUpload,
  IconX,
  StudioHeading,
  SleevePrint,
  StatusBadge,
  formatUtcSeconds,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
} from '@stemproof/ui'
import type { KeySession } from '../keys/session'
import { importMonoFile } from '../media/import'
import { formatXlm, parseXlm } from '../orders/money'
import { offerDigest, type Offer } from './exchange'
import { createQuote, type RequestFile, type Source } from './quote'
import { signConsent } from './sign'
import { hex, parts, readFile, reason, savePrivate, unhex } from './wire'

import { rights } from './permissions'

export function Arrangement({ recipe }: { recipe: string | null }) {
  const [showFrames, setShowFrames] = useState(false)
  if (recipe === null) {
    return <p className="sp-field-hint">Flexible arrangement within agreed permissions.</p>
  }
  const { tracks, masterFrames: frames } = decodeArrangement(unhex(recipe, 57))
  return (
    <section className="sp-card-subtle arrangement-box">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4>Fixed original arrangement</h4>
        <div className="flex items-center gap-2">
          <span className="sp-mono">{duration(frames)}</span>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => setShowFrames(true)}
          >
            Exact frame and gain values
          </button>
        </div>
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
              const {
                inFrame: inF,
                outFrame: outF,
                startFrame: startF,
                gainQ16: gain,
                mute: muted,
              } = tracks[i]!
              return (
                <tr key={part}>
                  <td>
                    <strong className="capitalize">{part}</strong>
                  </td>
                  <td className="sp-mono">
                    {duration(inF)} – {duration(outF)}
                  </td>
                  <td className="sp-mono">{duration(startF)}</td>
                  <td className="sp-mono">{Number(percent(gain).toFixed(2))}%</td>
                  <td>
                    {muted ? 'muted' : 'unmuted'}
                    <span className="sr-only">
                      {' '}
                      frames [{inF}, {outF}) entrance {startF} gain {gain}/{UNITY}
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Dialog.Root open={showFrames} onOpenChange={setShowFrames}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector" aria-label="Exact frame and gain values">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Exact frame and gain values</Dialog.Title>
                <Dialog.Description>{frames} frames at 48 kHz</Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                  <IconX size={15} />
                </button>
              </Dialog.Close>
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {tracks.map((track, i) => (
                <p className="sp-mono text-xs" key={parts[i]}>
                  {parts[i]} · frames [{track.inFrame}, {track.outFrame}) · entrance {track.startFrame} · gain{' '}
                  {track.gainQ16}/{UNITY}
                </p>
              ))}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}

export function MusicianReview({
  session,
  invitation,
  onOpenKey,
  walletMode = false,
}: {
  session: KeySession | null
  invitation?: File | undefined
  walletMode?: boolean
  onOpenKey?: () => void
}) {
  const [showVerification, setShowVerification] = useState(false)
  const [showOfferTable, setShowOfferTable] = useState(false)
  const share = useContext(ShareContext)
  const [reply, returnTo] = useState<import('../shareContext').ReturnAddress>()
  const [file, setFile] = useState<RequestFile | Offer>()
  const [brief, setBrief] = useState<CampaignBrief>()
  const [comparison, compare] = useState<'unchecked' | 'match' | 'blocked'>('unchecked')
  const [priceReady, priced] = useState(false)
  const [addressReady, addressed] = useState(false)
  const [account, setAccount] = useState<SelectedAccount | null>()
  const [intro, setIntro] = useState<Introduction>()
  const [review, setReview] = useState<{ price: string; payee: string; agreement: string }>()
  const [fileName, setFileName] = useState('')
  const [source, setSource] = useState<Source>()
  const [audition, play] = useState<File>()
  const [url, listen] = useState('')
  useEffect(() => {
    if (!audition) {
      listen('')
      return
    }
    const src = URL.createObjectURL(audition)
    listen(src)
    return () => URL.revokeObjectURL(src)
  }, [audition])
  const [sourceName, setSourceName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signed, store] = useState<import('../shareContext').Share>()
  const [status, setStatus] = useState('')
  const [flags, setFlags] = useState(0)
  const [approval, approve] = useState<{ key: KeySession; snapshot: string } | null>(null)
  const [deadlineInput, setDeadlineInput] = useState(() =>
    unixSecondsToUtcInput(Math.floor(Date.now() / 1000) + 86400),
  )

  const offer = file?.schema === 'stemproof/offer/1' ? file : undefined
  const request = file?.schema === 'stemproof/request/1' ? file : undefined
  const context = request ?? offer?.purchase
  const terms = request?.terms ?? offer?.privateTerms
  const expected = request?.source ?? (offer && offer.purchase.items[offer.slot]!.source)
  const expectedKey = offer?.purchase.items[offer.slot]?.musician ?? account?.publicKey
  const wrongKey = !!(expectedKey && session && session.publicKey !== expectedKey)
  const key = session?.role === 'musician' && !wrongKey ? session : null
  const snapshot = () =>
    JSON.stringify([file, source, brief, comparison, account, intro, review, flags, deadlineInput])
  const approved = !!key && approval?.key === key && approval.snapshot === snapshot()

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    store(undefined)
    approve(null)
    try {
      await work()
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  function openFile(input: File) {
    setFile(undefined)
    setFileName(input.name)
    setFlags(0)
    setDeadlineInput(unixSecondsToUtcInput(Math.floor(Date.now() / 1000) + 86400))
    setReview(undefined)
    setBrief(undefined)
    compare('unchecked')
    priced(false)
    addressed(false)
    setAccount(undefined)
    setIntro(undefined)
    void run(async () => {
      const next = openInvitation(await readFile(input))
      const address = addresses.get(input)
      if (
        address &&
        (next.file.schema !== 'stemproof/' + address.kind + '/1' ||
          (address.part && parts[next.file.slot] !== address.part))
      )
        throw Error('This transfer does not match the invited part or request type.')
      returnTo(address)
      setBrief(next.brief)
      setAccount(next.account)
      setIntro(next.introduction)
      setFile(next.file)
      recordAction(
        'request',
        next.file.schema === 'stemproof/request/1' ? 'Quote requested' : 'Final offer to review',
      )
    })
  }
  useEffect(() => {
    if (invitation) openFile(invitation)
  }, [invitation])

  async function sign(values: FormData) {
    if (comparison === 'blocked') throw Error('Resolve the brief mismatch before signing.')
    if (
      !file ||
      !key ||
      !source ||
      !approved ||
      approval?.snapshot !== snapshot() ||
      !matched ||
      (request && !review)
    ) {
      throw new Error('Review the recording and confirm your account first.')
    }
    const value = (name: string) => String(values.get(name) ?? '')
    if (
      request &&
      review &&
      (utcInputToUnixSeconds(value('deadline')) !== utcInputToUnixSeconds(deadlineInput) ||
        value('price') !== review.price ||
        value('payee') !== review.payee ||
        value('agreement') !== review.agreement)
    ) {
      setReview(undefined)
      throw Error('Your quote changed. Review the updated values before signing.')
    }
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
    if (!reply) savePrivate(parts[file.slot] + '-' + kind, response)
    store({
      kind,
      reply,
      part: parts[file.slot],
      read: () => new TextEncoder().encode(JSON.stringify(response)),
    })
    recordAction(
      'request',
      reply
        ? 'Signed ' + kind + ' ready to share'
        : request
          ? 'Quote downloaded · Return it to your producer'
          : 'Consent downloaded · Return it to your producer',
    )
    setStatus(
      reply ? 'Signed ' + kind + ' ready. Share it with the producer.' : 'Signed ' + kind + ' downloaded.',
    )
  }

  function reviewQuote(form: HTMLFormElement) {
    if (!form.reportValidity()) return
    setError('')
    const data = new FormData(form)
    const price = String(data.get('price'))
    const payee = String(data.get('payee'))
    const agreement = String(data.get('agreement'))
    try {
      if (parseXlm(price) === 0n) throw Error('Enter a price greater than zero.')
      const deadline = utcInputToUnixSeconds(deadlineInput)
      if (!deadline || Number(deadline) * 1000 <= Date.now())
        throw Error('Choose a future deadline for the producer to accept your quote.')
      if (!validPayout(payee))
        throw Error(walletMode ? 'Connect the assigned wallet first.' : 'Enter the public Stellar payout address starting with G.')
      if (!agreement.trim()) throw Error('Describe your agreement with the producer.')
      if (!(flags & 64) && !terms?.initialRecipe)
        throw Error(
          'To keep the mix fixed, ask the producer for a locked arrangement. Only allow shorter versions if you agree.',
        )
      setReview({ price, payee, agreement })
      requestAnimationFrame(() => document.getElementById('quote-preview')?.focus())
    } catch (e) {
      setError(reason(e))
    }
  }

  const matched = Boolean(source && expected && source.digest === expected)

  return (
    <>
      <StudioHeading
        artwork={file ? undefined : 'requests'}
        title={
          file
            ? (offer ? 'Final approval for ' : 'Invitation to play ') + parts[file.slot]
            : 'Review a contribution'
        }
      >
        <p>
          {!file
            ? 'Open the producer’s request or final offer with your original WAV. You can read everything before signing.'
            : offer
              ? 'Check the entire order. Signing gives final consent to this version.'
              : matched
                ? 'Choose your price and permissions. You’ll sign the final offer separately.'
                : 'Check the project and match your original WAV before quoting.'}
        </p>
        {file && (
          <StatusBadge tone="info">
            {parts[file.slot]} · {offer ? 'Final consent' : 'Preliminary quote'}
          </StatusBadge>
        )}
        {!file && import.meta.env.STEMPROOF_SITE && (
          <div className="mt-4">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#invited">
              I’ve been invited <IconArrowRight size={14} />
            </a>
          </div>
        )}
      </StudioHeading>
      <section className="fc-band musician-review" aria-label="Musician approval">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const values = new FormData(event.currentTarget)
            void run(() => sign(values))
          }}
        >
          <fieldset disabled={busy} className="fieldset-reset">
            {offer && (
              <Steps
                label="Final approval checklist"
                steps={[
                  ['Confirm recording', matched, 'recording-input'],
                  [walletMode ? 'Wallet' : 'Signing key', !!key || signed?.kind === 'consent', 'signing-setup'],
                  [
                    'Review full order',
                    !!approved || signed?.kind === 'consent',
                    matched ? 'final-order' : 'recording-input',
                  ],
                  [
                    'Sign & return',
                    signed?.kind === 'consent',
                    matched ? 'quote-preview' : 'recording-input',
                  ],
                ]}
              />
            )}
            {request && (
              <Steps
                steps={[
                  ['Confirm recording', matched, 'recording-input'],
                  [walletMode ? 'Wallet' : 'Signing key', !!key || signed?.kind === 'quote', 'signing-setup'],
                  ...(walletMode ? [] : [['Payment account', addressReady, matched ? 'payout-input' : 'recording-input'] as [string, boolean, string]]),
                  ['Choose price', priceReady, matched ? 'price-input' : 'recording-input'],
                  ['Review permissions', !!review, matched ? 'permissions-input' : 'recording-input'],
                  [
                    'Sign & return',
                    signed?.kind === 'quote',
                    review ? 'quote-preview' : matched ? 'permissions-input' : 'recording-input',
                  ],
                ]}
              />
            )}
            <div className="contribution-files">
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
                        aria-label="Request or offer file"
                        accept=".json"
                        className="sr-only-file"
                        onChange={(event) => {
                          const input = event.target.files?.[0]
                          if (!input) return
                          event.target.value = ''
                          openFile(input)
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
                        id="recording-input"
                        aria-label="Your original recording"
                        accept=".wav"
                        className="sr-only-file"
                        onChange={(event) => {
                          const input = event.target.files?.[0]
                          if (!input) return
                          event.target.value = ''
                          priced(false)
                          addressed(false)
                          setReview(undefined)
                          setFlags(0)
                          play(undefined)
                          setSource(undefined)
                          setSourceName(input.name)
                          void run(async () => {
                            const { digest, frames, hasMetadata } = await importMonoFile(input)
                            if (hasMetadata) setSourceName(input.name + ' · Extra WAV metadata ignored')
                            play(input)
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

            {url && (
              <>
                <p className="room-note mt-3">
                  Listen to your own export. Check the take and part against your session before approving.
                </p>
                <audio className="mt-3 w-full" aria-label="Listen to your recording" controls src={url} />
              </>
            )}
            {source && (
              <div className="mt-3 flex items-center gap-2 flex-wrap">
                <span className="sp-field-hint">Recording</span>
                <bdi>{sourceName}</bdi>
                <span className="sp-mono">({(source.frames / 48000).toFixed(2)} s)</span>
              </div>
            )}

            {file && context && terms && (
              <div className="flex flex-col gap-4 mt-4">
                {source && (
                  <div
                    role="status"
                    className={matched ? 'sp-alert sp-alert-pass' : 'sp-alert sp-alert-fail'}
                  >
                    {matched
                      ? 'Recording matches.'
                      : 'Recording mismatch. Ask the producer which original ' +
                        parts[file.slot] +
                        ' WAV they used. Replace your recording with that exact export to continue.'}
                  </div>
                )}

                <div className="sp-card-subtle musician-brief">
                  <div className="invitation-heading">
                    <SleevePrint id={terms.campaignId} />
                    <h3>
                      <bdi>{intro?.project || 'Unnamed campaign'}</bdi>
                    </h3>
                  </div>
                  <dl className="kv-grid mt-3">
                    <dt>Requested by</dt>
                    <dd>
                      <bdi>{intro?.producer || 'Name not provided'}</bdi>
                    </dd>
                    <dt>Client</dt>
                    <dd>
                      <bdi>{intro?.client || 'Name not provided'}</bdi>
                    </dd>
                    <dt>Recording</dt>
                    <dd>
                      {parts[file.slot]}{' '}
                      {intro?.musician && (
                        <>
                          {' '}
                          · <bdi>{intro.musician}</bdi>
                        </>
                      )}
                    </dd>
                    {account !== undefined && (
                      <>
                        <dt>Producer’s selection</dt>
                        <dd>
                          {account ? (
                            <span className="flex flex-wrap gap-2 items-center">
                              <bdi>{account.displayLabel}</bdi>
                              <Fingerprint label="Selected signing key" value={account.publicKey} />
                            </span>
                          ) : (
                            'Open to the reviewed roster'
                          )}
                        </dd>
                      </>
                    )}
                    <dt>Use</dt>
                    <dd>Advertising</dd>
                    {brief && (
                      <>
                        <dt>Forwarded brief</dt>
                        <dd>
                          <bdi>{brief.label}</bdi>
                        </dd>
                        <dt>Intended use</dt>
                        <dd>{formatUtcSeconds(brief.useAt)}</dd>
                      </>
                    )}
                    <dt>Starts</dt>
                    <dd>{formatUtcSeconds(terms.validFrom)}</dd>
                    <dt>Ends before</dt>
                    <dd>{formatUtcSeconds(terms.validUntil)}</dd>
                    {offer && (
                      <>
                        <dt>Your payment</dt>
                        <dd>{formatXlm(offer.purchase.items[file.slot]!.price)} test XLM</dd>
                        <dt>Your payout address</dt>
                        <dd className="break-all">{offer.purchase.items[file.slot]!.payee}</dd>
                      </>
                    )}
                  </dl>
                  <p className="room-note">
                    Names are unverified labels. Confirm who sent this and check the client and campaign
                    independently before signing.
                  </p>
                  {account && intro?.musician && account.displayLabel !== intro.musician && (
                    <p className="room-note">
                      The musician name differs from the selected account. Check the alias and public key
                      against your registration before signing.
                    </p>
                  )}
                  {wrongKey && (
                    <p className="sp-alert sp-alert-fail mb-3" role="alert">
                      {walletMode ? 'This account doesn’t match the assigned part. Switch wallets or ask your producer to check the account.' : 'The unlocked key doesn’t match this part. Open the assigned key or ask your producer to check the account.'}
                    </p>
                  )}
                  {brief && (
                    <div className="mb-3">
                      <p className="sp-field-hint mb-3">
                        The producer included this copy. The label and intended time are unsigned. Compare a
                        separate copy from the client here.
                      </p>
                      <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                        Compare my brief
                        <input
                          className="sr-only-file"
                          type="file"
                          accept=".json"
                          aria-label="Compare my brief"
                          onChange={(e) => {
                            const selected = e.target.files?.[0]
                            e.target.value = ''
                            if (!selected) return
                            compare('blocked')
                            void run(async () => {
                              const b = await readBrief(selected)
                              if (
                                b.label !== brief.label ||
                                b.campaignId !== brief.campaignId ||
                                b.recipientId !== brief.recipientId ||
                                b.useAt !== brief.useAt
                              )
                                return
                              compare('match')
                            })
                          }}
                        />
                      </label>
                      {comparison === 'match' && (
                        <p role="status" className="room-note">
                          Both copies have the same label, IDs and intended use.
                        </p>
                      )}
                      {comparison === 'blocked' && !busy && (
                        <p role="alert" className="sp-alert sp-alert-fail mt-3">
                          Couldn’t match the briefs. Check the file with the client or ask for a corrected
                          invitation. Signing is paused.
                        </p>
                      )}
                    </div>
                  )}
                  <div>
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      onClick={() => setShowVerification(true)}
                    >
                      <IconInfo size={14} />
                      <span>View verification details</span>
                    </button>
                    <Dialog.Root open={showVerification} onOpenChange={setShowVerification}>
                      <Dialog.Portal>
                        <Dialog.Overlay className="scrim" />
                        <Dialog.Content className="inspector" aria-label="Verification details">
                          <div className="sp-modal-head">
                            <div>
                              <Dialog.Title>Verification details</Dialog.Title>
                              <Dialog.Description>
                                Recording digest, network, and contract identifiers for this request.
                              </Dialog.Description>
                            </div>
                            <Dialog.Close asChild>
                              <button
                                type="button"
                                className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                                aria-label="Close"
                              >
                                <IconX size={15} />
                              </button>
                            </Dialog.Close>
                          </div>
                          {source && (
                            <div className="mt-3">
                              <Fingerprint label="Selected recording SHA-256" value={source.digest} />
                            </div>
                          )}
                          <dl className="kv-grid mt-3">
                            <dt>Expected recording</dt>
                            <dd>
                              <Fingerprint label="Expected recording" value={expected ?? ''} />
                            </dd>
                            <dt>Stellar testnet</dt>
                            <dd>
                              <Fingerprint label="Network ID" value={context.networkId} />
                            </dd>
                            <dt>Checkout contract</dt>
                            <dd>
                              <Fingerprint label="Checkout contract" value={context.checkout} />
                            </dd>
                            <dt>Payer</dt>
                            <dd>
                              <Fingerprint label="Payer G account" value={context.payer} />
                            </dd>
                            <dt>Order</dt>
                            <dd>
                              <Fingerprint label="Order ID" value={context.orderId} />
                            </dd>
                            <dt>Campaign</dt>
                            <dd>
                              <Fingerprint label="Campaign ID" value={terms.campaignId} />
                            </dd>
                            <dt>Recipient</dt>
                            <dd>
                              <Fingerprint label="Recipient ID" value={terms.recipientId} />
                            </dd>
                            <dt>Editor</dt>
                            <dd>
                              <Fingerprint label="Editor key" value={terms.editor} />
                            </dd>
                            <dt>Use period (UTC)</dt>
                            <dd>
                              {formatUtcSeconds(terms.validFrom)} to {formatUtcSeconds(terms.validUntil)}
                            </dd>
                          </dl>
                        </Dialog.Content>
                      </Dialog.Portal>
                    </Dialog.Root>
                  </div>
                </div>
                {!source && (
                  <p>
                    A preview cannot confirm the recording. Choose your own original {parts[file.slot]} WAV
                    above to compare its samples.
                  </p>
                )}
                {matched && (
                  <>
                    <Arrangement recipe={terms.initialRecipe} />

                    {request && (
                      <fieldset
                        key={fileName}
                        className="sp-card fieldset-reset quote-form"
                        onChange={() => {
                          setError('')
                          approve(null)
                          setReview(undefined)
                          store(undefined)
                          setStatus('')
                        }}
                      >
                        <h3>What would you like to charge?</h3>
                        <p className="room-note">
                          Test XLM has no cash value. Set a deadline for the producer to accept this price.
                          You’ll review the full order separately.
                        </p>
                        <div className="grid-2">
                          <label className="sp-field">
                            Price in XLM
                            <input
                              name="price"
                              id="price-input"
                              onChange={(e) => {
                                try {
                                  priced(parseXlm(e.target.value) > 0n)
                                } catch {
                                  priced(false)
                                }
                              }}
                              className="sp-input sp-input-mono"
                              inputMode="decimal"
                              placeholder="2"
                              required
                            />
                          </label>
                          <label className="sp-field">
                            Accept before (UTC)
                            <input
                              name="deadline"
                              type="datetime-local"
                              step="1"
                              className="sp-input"
                              required
                              value={deadlineInput}
                              onChange={(e) => {
                                setDeadlineInput(e.target.value)
                                approve(null)
                              }}
                            />
                          </label>
                        </div>

                        {walletMode ? <input name="payee" type="hidden" value={key?.payout ?? ''} /> : <label className="sp-field mt-3">
                          Payout address (G...)
                          <input
                            name="payee"
                            id="payout-input"
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(e) => addressed(validPayout(e.target.value))}
                            className="sp-input sp-input-mono"
                            placeholder="G..."
                            required
                          />
                        </label>}

                        <div className="mt-3">
                          {!walletMode && <><p className="sp-field-hint mb-3">
                            Copy the public address from your Stellar testnet wallet. Check it against your
                            registered payout. Keep your wallet secret private.
                          </p>
                          <PayoutHelp /></>}
                          <h3 id="permissions-input" tabIndex={-1}>
                            What can they do with your recording?
                          </h3>
                          {!terms.initialRecipe && (
                            <p className="room-note">
                              This request allows a flexible arrangement. If you don’t want shorter versions,
                              ask for a locked arrangement before quoting.
                            </p>
                          )}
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
                        <p className="sp-field-hint mt-2">
                          Describe what the client may use, where and for how long. Make sure the text agrees
                          with the permissions above.
                        </p>
                        <button
                          className="fc-btn fc-btn-primary mt-4"
                          type="button"
                          onClick={(e) => reviewQuote(e.currentTarget.form!)}
                        >
                          Review my quote
                        </button>
                      </fieldset>
                    )}

                    {offer && (
                      <div className="sp-card" id="final-order" tabIndex={-1}>
                        <p className="room-note">
                          Signing consent approves the full order below. Check all three payments and your
                          agreement against your quote.
                        </p>
                        <h4>Payments in this order</h4>
                        <dl className="kv-grid my-3">
                          {offer.purchase.items.map((item) => (
                            <div key={item.slot} className="contents">
                              <dt className="capitalize">{parts[item.slot]}</dt>
                              <dd>
                                {formatXlm(item.price)} test XLM · accept before{' '}
                                {formatUtcSeconds(item.acceptBefore)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <div>
                          <button
                            type="button"
                            className="fc-btn fc-btn-secondary fc-btn-sm"
                            onClick={() => setShowOfferTable(true)}
                          >
                            <IconInfo size={14} />
                            <span>{walletMode ? 'Check musician wallets' : 'Check all signing keys and payment accounts'}</span>
                          </button>
                          <Dialog.Root open={showOfferTable} onOpenChange={setShowOfferTable}>
                            <Dialog.Portal>
                              <Dialog.Overlay className="scrim" />
                              <Dialog.Content
                                className="inspector inspector-wide"
                                aria-label="Signing keys and payment accounts"
                              >
                                <div className="sp-modal-head">
                                  <div>
                                    <Dialog.Title>Order summary</Dialog.Title>
                                    <Dialog.Description>
                                      Check every musician key and payout destination before signing consent.
                                    </Dialog.Description>
                                  </div>
                                  <Dialog.Close asChild>
                                    <button
                                      type="button"
                                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                                      aria-label="Close"
                                    >
                                      <IconX size={15} />
                                    </button>
                                  </Dialog.Close>
                                </div>
                                <div className="mt-3">
                                  <Fingerprint label="Order digest" value={hex(offerDigest(offer, 0))} />
                                </div>
                                <div className="overflow-x-auto mt-3">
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
                                          <td>
                                            <strong className="capitalize">{parts[item.slot]}</strong>
                                          </td>
                                          <td>
                                            <Fingerprint
                                              label={`${parts[item.slot]} key`}
                                              value={item.musician}
                                            />
                                          </td>
                                          <td>
                                            <Fingerprint
                                              label={`${parts[item.slot]} payout`}
                                              value={item.payee}
                                            />
                                          </td>
                                          <td className="sp-mono col-num">{formatXlm(item.price)} XLM</td>
                                          <td>{formatUtcSeconds(item.acceptBefore)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </Dialog.Content>
                            </Dialog.Portal>
                          </Dialog.Root>
                        </div>
                        <h4 className="mt-4">Your agreement</h4>
                        <pre className="agreement-pre mt-2">{offer.privateTerms.agreement}</pre>
                        <div className="rights-summary mt-2">
                          {rights.map(([title], i) => (
                            <StatusBadge
                              key={title}
                              tone={offer.privateTerms.flags & (1 << i) ? 'pass' : 'neutral'}
                            >
                              {title}: {offer.privateTerms.flags & (1 << i) ? 'Yes' : 'No'}
                            </StatusBadge>
                          ))}
                        </div>
                      </div>
                    )}

                    {(offer || review) && (
                      <div
                        className="sp-card-subtle"
                        id="quote-preview"
                        tabIndex={-1}
                        style={{ scrollMarginTop: 76 }}
                      >
                        {review && request && (
                          <>
                            <h3>
                              {review.price} test XLM for {parts[file.slot]}
                            </h3>
                            <p className="room-note break-all">
                              Pay to {review.payee} · Accept before {deadlineInput.replace('T', ' ')} UTC
                            </p>
                            <p>
                              {rights
                                .filter((_, i) => flags & (1 << i))
                                .map(([name]) => name)
                                .join(' · ') || 'No permissions selected'}
                            </p>
                            <pre className="agreement-pre my-3">{review.agreement}</pre>
                          </>
                        )}
                        <label className="consent-check">
                          <input
                            type="checkbox"
                            disabled={!key || comparison === 'blocked'}
                            checked={approved}
                            onChange={(event) =>
                              approve(event.target.checked && key ? { key, snapshot: snapshot() } : null)
                            }
                          />
                          <span>
                            I approve this{' '}
                            {offer ? 'entire order and my agreement' : 'recording, price and terms'}. I
                            matched my own recording and confirmed the client and payout.
                          </span>
                        </label>
                        {!key && !signed && (
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            <button
                              className="fc-btn fc-btn-secondary fc-btn-sm"
                              type="button"
                              onClick={() => {
                                if (onOpenKey) onOpenKey()
                                else
                                  document.getElementById('signing-setup')?.scrollIntoView({ block: 'start' })
                              }}
                            >
                              <IconKey size={13} />
                              <span>
                                {walletMode ? (wrongKey ? 'Switch wallet' : 'Connect wallet') : wrongKey
                                  ? 'Switch to the assigned signing key'
                                  : 'Set up or unlock my signing key'}
                              </span>
                            </button>
                            {!walletMode && <span className="sp-field-hint">before signing. Keep your private key to yourself.</span>}
                          </div>
                        )}
                        <div className="mt-3">
                          <button
                            type="submit"
                            className="fc-btn fc-btn-primary"
                            disabled={!approved || !key || !matched || comparison === 'blocked'}
                          >
                            {offer ? 'Sign consent' : 'Sign quote'}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </fieldset>
        </form>

        {!file && !import.meta.env.STEMPROOF_SITE && (
          <p className="section-lead mt-4">
            Invited to join a roster? Create a musician key below and share only your public details.
          </p>
        )}
        {error && (
          <p role="alert" className="sp-alert sp-alert-fail mt-3">
            {error}
          </p>
        )}
        {status && (
          <div role="status" className="sp-alert sp-alert-pass mt-3">
            <p>
              {status}{' '}
              {!signed?.reply && (
                <>Send only the downloaded {signed?.kind} file to the producer privately. </>
              )}
              {signed?.kind === 'quote'
                ? 'Open the final offer here with your original WAV. Review all three payments.'
                : 'Ask for the delivery and check your payout under License & splits after checkout.'}
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-3">
              {signed?.reply && (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() =>
                    savePrivate(
                      signed.part + '-' + signed.kind,
                      JSON.parse(new TextDecoder().decode(signed.read())),
                    )
                  }
                >
                  Download private copy
                </button>
              )}
              <MessageCopy
                text={
                  'I’ve attached my signed ' +
                  signed?.kind +
                  ' for ' +
                  (intro?.project || 'your campaign') +
                  '. Please import it under contributor approvals.'
                }
                label="Copy reply"
              />
              {signed?.kind === 'consent' && import.meta.env.STEMPROOF_SITE && (
                <a href="#verify" className="fc-btn fc-btn-secondary fc-btn-sm">
                  <span>Check payment on a delivered WAV</span>
                  <IconArrowRight size={14} />
                </a>
              )}
              {share && signed && (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => share(signed)}
                >
                  Share signed response
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  )
}
