import { Registration } from './offers/Setup'
import type { PayoutConnection } from './offers/PayoutConnection'
import { useContext, useState } from 'react'
import { ShareContext } from './shareContext'
import { KeyManager } from './keys/KeyManager'
import type { KeySession } from './keys/session'
import { MusicianReview } from './offers/MusicianReview'

export function Contributor({
  invitation,
  Connect,
  invited = false,
}: { invited?: boolean; invitation?: File | undefined; Connect?: typeof PayoutConnection } = {}) {
  const connected = useContext(ShareContext)
  const [session, setSession] = useState<KeySession | null>(null)
  const keys = (
    <KeyManager
      invited={invited}
      onSession={(value) => {
        setSession(value)
        if (value?.role !== 'musician') return
        requestAnimationFrame(() => {
          const selector = invited
            ? '#payment-setup'
            : '.musician-review button[type="submit"], .musician-review #payout-input'
          const next =
            (!invited && document.getElementById('quote-preview')) ||
            document.querySelector<HTMLElement>(selector)
          next?.scrollIntoView({ block: 'center' })
        })
      }}
    />
  )
  return (
    <>
      {connected && !invitation && (
        <a className="sp-link-btn" href="#team">
          Open encrypted team requests
        </a>
      )}
      {invited ? (
        <section className="fc-band">
          <h2>You’ve been invited to play</h2>
          <p className="section-lead">
            First, get on the team’s roster. This step gives no permission to use your recording. The producer
            will send a separate request for your price and terms. Returning musicians can choose Use existing
            to reopen their encrypted backup.
          </p>
          <p className="room-note">
            <a href="#contributor" className="sp-link-btn">
              Already have a request or offer?
            </a>
          </p>
        </section>
      ) : (
        session?.role !== 'editor' && <MusicianReview session={session} invitation={invitation} />
      )}
      {invited ? (
        keys
      ) : (
        <details
          id="signing-setup"
          open={!import.meta.env.STEMPROOF_SITE || !!session}
          style={{ scrollMarginTop: 72 }}
        >
          <summary className="fc-band fc-band-tight">
            {session ? 'Manage signing key' : 'Set up or unlock a signing key'}
          </summary>
          {keys}
        </details>
      )}
      {!invited && import.meta.env.STEMPROOF_SITE && session?.role !== 'editor' && (
        <details>
          <summary className="fc-band fc-band-tight">Check a test wallet or share public details</summary>
          <Registration session={session} Connect={Connect} />
        </details>
      )}
      {(invited || !import.meta.env.STEMPROOF_SITE) && session?.role !== 'editor' && (
        <Registration session={session} Connect={Connect} />
      )}
      {session?.role === 'editor' && (
        <section className="fc-band fc-band-tight">
          <h3>Editor key active</h3>
          <p className="sp-field-hint mt-1">
            Share the public key above with the producer for policy enrollment.
          </p>
        </section>
      )}
    </>
  )
}
