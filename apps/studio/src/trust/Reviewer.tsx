import { useState } from 'react'
import { MessageCopy, reviewKit } from '@stemproof/ui'
import { PolicyEnroll, downloadBytes, type TrustBundle } from './PolicyEnroll'
import { TrustSetup } from './TrustSetup'

export function Reviewer() {
  const [mode, choose] = useState<'new' | 'existing'>()
  const [ready, setReady] = useState<TrustBundle>()
  const [confirmed, confirm] = useState(false)
  function open(t: TrustBundle) {
    setReady(t)
    confirm(false)
    window.scrollTo(0, 0)
  }
  if (ready)
    return (
      <section className="room">
        <h2>Check the roster before sending</h2>
        <p className="room-note">
          Read each full key and payout back to its owner using a known contact. Check the deployment and
          coverage with the network administrator. Local validation alone can’t identify these people.
        </p>
        <p className="room-note">
          {ready.policy.epoch} · Ledgers {ready.policy.firstLedger} to {ready.policy.lastLedger}
        </p>
        <details className="mb-3">
          <summary>Deployment and validator details</summary>
          <pre className="agreement-pre">
            {JSON.stringify({ ...ready.policy, signers: undefined }, null, 2)}
          </pre>
        </details>
        {ready.policy.signers.map((s) => (
          <div className="person-row" key={s.publicKey}>
            <strong>
              <bdi>{s.displayLabel}</bdi> · {s.role}
            </strong>
            <p className="sp-field-hint break-all">Signing key · {s.publicKey}</p>
            {s.role === 'musician' && <p className="sp-field-hint break-all">Payout · {s.payout}</p>}
          </div>
        ))}
        <label className="consent-check mt-4">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I
          independently checked the deployment, coverage, identities, keys and payouts.
        </label>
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
            Download team setup file
          </button>
          {confirmed && (
            <MessageCopy
              label="Copy handoff"
              text="I’ve attached the reviewed team file. Call me to check its source and roster. Use it in team setup as a producer or as your review kit when checking the delivery."
            />
          )}
          <button
            type="button"
            className="sp-link-btn"
            onClick={() => {
              setReady(undefined)
              choose(undefined)
            }}
          >
            Review another team
          </button>
        </div>
      </section>
    )
  return (
    <>
      <section className="room">
        <h2>Confirm a team independently</h2>
        <p className="room-note">
          The producer and client rely on you to check who can sign and where test payments go. If you’re
          approving your own details, ask them to choose another reviewer.
        </p>
        <ol className="key-instructions">
          <li>
            Contact each musician and the editor separately. Ask for their public signing keys and each
            musician’s Stellar testnet payout address. Never request a private file or password.
          </li>
          <li>
            Get the deployment record, validator fingerprint and covered ledger range from a trusted network
            administrator. Compare them with the values below. Suggested values need your confirmation. If
            anything is missing, pause and ask the administrator.
          </li>
          <li>
            Check the roster, then send the reviewed team file directly to both parties. A testnet reset
            requires a new review.
          </li>
        </ol>
        <div className="flex gap-3 flex-wrap mt-4">
          <button
            type="button"
            className={'fc-btn ' + (mode === 'existing' ? 'fc-btn-secondary' : 'fc-btn-primary')}
            aria-pressed={mode === 'new'}
            onClick={() => choose('new')}
          >
            Create a team file
          </button>
          <button
            type="button"
            className={'fc-btn ' + (mode === 'existing' ? 'fc-btn-primary' : 'fc-btn-secondary')}
            aria-pressed={mode === 'existing'}
            onClick={() => choose('existing')}
          >
            Check existing review files
          </button>
        </div>
      </section>
      {mode === 'new' ? (
        <PolicyEnroll onOpen={open} reviewer />
      ) : mode === 'existing' ? (
        <TrustSetup guided reviewer onOpen={open} />
      ) : null}
    </>
  )
}
