import {
  Dialog,
  MessageCopy,
  IconCheck,
  IconExternalLink,
  IconInfo,
  IconX,
} from '@stemproof/ui'
import type { PayoutConnection } from './PayoutConnection'
import { validPayout } from '@stemproof/generated/stemproof.js'
import { useState } from 'react'
import type { KeySession } from '../keys/session'
import { savePrivate } from './wire'
import { isWebOrigin } from '../webOrigin'

export function PayoutHelp() {
  const [open, setOpen] = useState(false)
  return (
    <div className="setup-help">
      <button
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        onClick={() => setOpen(true)}
      >
        <IconInfo size={14} />
        Need a test account or lost access?
      </button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Payout account guide</Dialog.Title>
                <Dialog.Description>
                  Create or restore a Stellar testnet public address before quoting stems.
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
            <ol className="key-instructions mt-4">
              <li>
                Use a dedicated test account. Online, open{' '}
                <a
                  className="sp-explorer-link"
                  target="_blank"
                  rel="noopener noreferrer"
                  href="https://lab.stellar.org/account/create?%24=network%24id%3Dtestnet"
                >
                  Stellar Lab
                  <IconExternalLink size={12} />
                </a>{' '}
                and check that Testnet is selected.
              </li>
              <li>
                Choose Generate keypair. Save the credentials securely before closing the tab and use Fund to
                activate the test account. Test XLM has no cash value.
              </li>
              <li>
                Copy only the public address beginning with G. Never paste an S secret, recovery phrase or
                wallet password here.
              </li>
              <li>
                If your account was reset or lost, stop and verify the replacement before enrolling again. Ask the
                producer for a fresh request before quoting.
              </li>
            </ol>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
export function Registration({
  session,
  Connect,
}: {
  session: KeySession | null
  Connect?: typeof PayoutConnection | undefined
}) {
  const [payout, set] = useState('')
  const [automatic, managed] = useState(false)
  const key = session?.role === 'musician' ? session.publicKey : ''
  const valid = validPayout(payout)
  return (
    <section className="fc-band" id="payment-setup">
      <h2>2. Set up your payment account</h2>
      <p className="room-note">
        Test XLM has no cash value. Use a Stellar testnet account you control. Typing an address checks its
        format only.
      </p>
      <label className="sp-field">
        Public testnet address
        <input
          value={payout}
          onChange={(e) => set(e.target.value.trim())}
          className="sp-input sp-input-mono"
          placeholder="G…"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {payout && (
        <p role="status" className="sp-field-hint mt-2">
          {valid
            ? 'Address format checked.'
            : 'Check the full public address in your test wallet. It starts with G and contains 56 characters.'}
        </p>
      )}
      {Connect && isWebOrigin() && (
        <Connect session={session} payout={payout} select={set} onAutomatic={managed} />
      )}
      <PayoutHelp />
      {automatic ? <>
        <h2 className="mt-6">3. Review your offer in Inbox</h2>
        <p className="room-note">Once your key and payout are verified, wait for the producer’s request. Check the recording, price and rights before signing.</p>
        <a className="sp-link-btn" href="#team">Open Inbox</a>
      </> : <>
      <h2 className="mt-6">3. Confirm with your reviewer</h2>
      <p className="room-note">
        Send only your public key and payout address to the reviewer named in your invitation. Call them on a
        known number to compare both values. Keep your encrypted key file and passphrase private.
      </p>
      {key && valid ? (
        <div className="flex gap-3 flex-wrap items-center">
          <button
            type="button"
            className="fc-btn fc-btn-primary"
            onClick={() =>
              savePrivate('musician-public', {
                schema: 'stemproof/musician-public/1',
                publicKey: key,
                payout,
              })
            }
          >
            Download public details
          </button>
          <MessageCopy
            label="Copy public details"
            text={
              'Please confirm my details with me separately.\nPublic signing key ' +
              key +
              '\nStellar testnet address ' +
              payout
            }
          />
        </div>
      ) : (
        <p className="sp-field-hint">
          {key
            ? 'Enter your test address above.'
            : 'Unlock your musician key above to prepare your public details.'}
        </p>
      )}
      <p className="room-note mt-4">
        After review, wait for the producer’s separate request. You’ll need your original WAV, saved key and
        test address.
      </p>
      </>}
    </section>
  )
}
function jump(id: string) {
  const target = document.getElementById(id)
  if (target instanceof HTMLDetailsElement) target.open = true
  target?.scrollIntoView({ block: 'center' })
  const control = target?.querySelector<HTMLElement>('input,button,summary')
  ;(control ?? target)?.focus({ preventScroll: true })
}
export function Steps({
  steps,
  label = 'Quote checklist',
}: {
  steps: [string, boolean, string][]
  label?: string
}) {
  const next = steps.findIndex(([, done]) => !done)
  return (
    <ol className="quote-steps" aria-label={label}>
      {steps.map(([name, done, id], i) => (
        <li key={name}>
          <button
            type="button"
            aria-label={name + (done ? ', completed' : '')}
            onClick={() => jump(id)}
            aria-current={next === i ? 'step' : undefined}
          >
            <span aria-label={done ? 'Completed' : undefined}>{done ? <IconCheck size={16} /> : i + 1}</span>
            {name}
          </button>
        </li>
      ))}
    </ol>
  )
}
