import { useState } from 'react'
import example from '../../../../fixtures/trust/policy.json'
import type { TrustBundle } from '../trust/PolicyEnroll'
import { TrustSetup } from '../trust/TrustSetup'

const exampleKeys = new Set(example.signers.map(s => s.publicKey))

// Reject known reuse before starting the pilot. Only the independent reviewer
// can confirm actual custody, freshness and ownership of the payout accounts.
export function PilotSetup({ onOpen }: { onOpen: (trust: TrustBundle) => void }) {
  const [error, report] = useState('')
  return (
    <>
      <div className="fc-band fc-band-tight">
        <h2>New testnet purchase</h2>
        <p className="section-lead">
          Ask your reviewer to confirm three musicians, their payout addresses and a separate editor.
          Collect new quotes and final approvals for this order.
        </p>
        {error && <p role="alert" className="sp-alert sp-alert-fail mt-2">{error}</p>}
      </div>
      <TrustSetup onOpen={trust => {
        const { signers } = trust.policy
        if (signers.some(s => exampleKeys.has(s.publicKey))) {
          report('Replace the example signing keys with independently confirmed keys for this session.')
        } else if (signers.filter(s => s.role === 'musician' && s.payout).length < 3 ||
                   !signers.some(s => s.role === 'editor')) {
          report('Ask the reviewer for all three payout bindings and the editor key.')
        } else {
          onOpen(trust)
        }
      }} />
    </>
  )
}

export function LiveOrder({ start }: { start: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="fc-band">
      <button
        type="button"
        className="fc-btn fc-btn-secondary"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Try a new testnet purchase
      </button>
      {open && (
        <div className="mt-3">
          <h3>Separate testnet session</h3>
          <p className="section-lead">
            Use Contributor to create and reopen a fresh key for each musician and the editor. Keep each
            encrypted key with its owner. Label team-controlled roles in the roster.
          </p>
          <p className="section-lead">
            Have a separate reviewer enroll the deployment and participants. Choose New project, supply the
            payer G account and exchange three quotes and three final consents. The payer reviews the fee and
            authorizes the transaction in Varial.
          </p>
          <div className="flex flex-wrap gap-3 mt-3">
            <a className="sp-link-btn" href="#contributor">Set up contributor keys</a>
            <a className="sp-link-btn" href="#reviewer">Review team bindings</a>
          </div>
          <p className="sp-field-hint mt-3">
            Start with a fresh policy and order. Confirm each signing key and payout separately.
            Open Orders to recover any interrupted checkout before starting another.
          </p>
          <button type="button" className="fc-btn fc-btn-primary mt-3" onClick={start}>
            Open testnet workspace
          </button>
        </div>
      )}
    </section>
  )
}
