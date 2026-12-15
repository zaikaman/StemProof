import { useState } from 'react'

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
          <button type="button" className="fc-btn fc-btn-primary mt-3" onClick={start}>
            Open testnet workspace
          </button>
        </div>
      )}
    </section>
  )
}
