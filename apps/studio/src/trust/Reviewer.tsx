import { useRef, useState } from 'react'
import {
  Dialog,
  GridTick,
  IconArrowLeft,
  IconDownload,
  IconFile,
  IconInfo,
  IconKey,
  IconLayers,
  IconPlus,
  IconX,
  MessageCopy,
  StudioHeading,
  SymbolIcon,
  reviewKit,
} from '@stemproof/ui'
import { PolicyEnroll, downloadBytes, type TrustBundle } from './PolicyEnroll'
import { TrustSetup } from './TrustSetup'
import './reviewer.css'

function ReviewSteps() {
  return (
    <ol className="review-steps-list">
      <li>
        <span>
          <IconKey size={19} />
        </span>
        <div>
          <h2>Contact each signer</h2>
          <p>
            Ask each musician and the editor separately for their public signing key. Confirm each musician’s
            Stellar testnet payout address. Never request a private file or password.
          </p>
        </div>
      </li>
      <li>
        <span>
          <IconLayers size={19} />
        </span>
        <div>
          <h2>Verify the testnet details</h2>
          <p>
            Check the deployment record, validator fingerprint and ledger range with a trusted network
            administrator. Confirm even the suggested values. If anything is missing, stop and ask.
          </p>
        </div>
      </li>
      <li>
        <span>
          <SymbolIcon name="team" />
        </span>
        <div>
          <h2>Share the reviewed roster</h2>
          <p>
            Check the roster, then send the same team file directly to the producer and client. Review it
            again after a testnet reset.
          </p>
        </div>
      </li>
    </ol>
  )
}

export function Reviewer() {
  const [mode, choose] = useState<'new' | 'existing'>()
  const [startedDraft, setStartedDraft] = useState(false)
  const existing = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState<TrustBundle>()
  const [confirmed, confirm] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [showChecklist, setShowChecklist] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  function returnToHeading() {
    window.scrollTo(0, 0)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }
  function open(t: TrustBundle) {
    setReady(t)
    confirm(false)
    returnToHeading()
  }
  if (ready)
    return (
      <>
        <StudioHeading headingRef={heading} title="Check the roster before sending">
          <p>
            Read each full key and payout back to its owner using a known contact. Check the deployment and
            coverage with the network administrator. Local validation alone can’t identify these people.
          </p>
        </StudioHeading>
        <section className="fc-band">
          <div className="review-roster">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <p className="sp-mono">
                {ready.policy.epoch} · Ledgers {ready.policy.firstLedger} to {ready.policy.lastLedger}
              </p>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setShowDetails(true)}
              >
                <IconInfo size={13} />
                <span>Deployment and validator details</span>
              </button>
            </div>
            <Dialog.Root open={showDetails} onOpenChange={setShowDetails}>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim" />
                <Dialog.Content
                  className="inspector inspector-wide"
                  aria-label="Deployment and validator details"
                >
                  <div className="sp-modal-head">
                    <div>
                      <Dialog.Title>Deployment and validator details</Dialog.Title>
                      <Dialog.Description>{ready.policy.epoch}</Dialog.Description>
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
                  <pre className="agreement-pre mt-3">
                    {JSON.stringify({ ...ready.policy, signers: undefined }, null, 2)}
                  </pre>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            {ready.policy.signers.map((s) => (
              <div className="review-signer" key={s.publicKey}>
                <strong>
                  <bdi>{s.displayLabel}</bdi> · {s.role}
                </strong>
                <p>
                  Signing key <code>{s.publicKey}</code>
                </p>
                {s.role === 'musician' && (
                  <p>
                    Payout <code>{s.payout}</code>
                  </p>
                )}
              </div>
            ))}
            <label className="consent-check">
              <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I
              independently checked the deployment, coverage, identities, keys and payouts.
            </label>
          </div>
          <p className="room-note mt-4">
            Send the same file directly to the producer and client through a trusted private channel. They can
            confirm its source by calling you. The producer opens it in team setup. The client uses it as the
            review kit.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={!confirmed}
              onClick={() =>
                downloadBytes(
                  'team.spteam',
                  'application/octet-stream',
                  reviewKit(ready.bytes, ready.validators),
                )
              }
            >
              <IconDownload /> Download team setup file
            </button>
            {confirmed && (
              <MessageCopy
                label="Copy handoff"
                text="I’ve attached the reviewed team file. Call me to check its source and roster. Use it in team setup as a producer or as your review kit when checking the delivery."
              />
            )}
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => {
                setReady(undefined)
                choose(undefined)
                setStartedDraft(false)
                returnToHeading()
              }}
            >
              <IconArrowLeft size={14} />
              <span>Review another team</span>
            </button>
          </div>
        </section>
      </>
    )
  return (
    <>
      <StudioHeading
        title="Confirm a team independently"
        headingRef={heading}
        artwork={mode ? undefined : 'review'}
      >
        <p>
          The producer and client rely on you to check who can sign and where test payments go. If you’re
          approving your own details, ask them to choose another reviewer.
        </p>
      </StudioHeading>
      <section className="fc-band reviewer-guide">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className={mode ? 'review-method' : 'review-start'}>
          {mode ? (
            <>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setShowChecklist(true)}
              >
                <IconInfo size={14} />
                Review checklist
              </button>
              <Dialog.Root open={showChecklist} onOpenChange={setShowChecklist}>
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content className="inspector inspector-wide" aria-label="Review checklist">
                    <div className="sp-modal-head">
                      <div>
                        <Dialog.Title>Review checklist</Dialog.Title>
                        <Dialog.Description>
                          Steps to verify before sharing the reviewed roster.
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
                    <div className="mt-4">
                      <ReviewSteps />
                    </div>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </>
          ) : (
            <ReviewSteps />
          )}
          <div className={mode ? 'fc-segmented' : 'review-actions'} role="group" aria-label="Team file">
            <button
              type="button"
              className={mode ? undefined : 'fc-btn fc-btn-primary'}
              aria-pressed={mode === 'new'}
              onClick={() => {
                setStartedDraft(true)
                choose('new')
                window.scrollTo(0, 0)
              }}
            >
              <IconPlus /> Create a team file
            </button>
            <button
              type="button"
              className={mode ? undefined : 'fc-btn fc-btn-secondary'}
              aria-pressed={mode === 'existing'}
              onClick={() => {
                choose('existing')
                window.scrollTo(0, 0)
              }}
            >
              <IconFile /> Check existing review files
            </button>
          </div>
        </div>
      </section>
      {startedDraft && (
        <div hidden={mode !== 'new'}>
          <PolicyEnroll onOpen={open} reviewer />
        </div>
      )}
      {mode && (
        <div ref={existing} hidden={mode !== 'existing'}>
          <TrustSetup
            guided
            reviewer
            onOpen={(bundle) => {
              // A file read can finish after the reviewer switches to their draft.
              if (existing.current && !existing.current.hidden) open(bundle)
            }}
          />
        </div>
      )}
    </>
  )
}
