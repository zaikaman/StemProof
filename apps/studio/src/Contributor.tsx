import { Registration } from './offers/Setup'
import { IconArrowRight, IconChevronDown, IconKey, StudioHeading, StatusBadge } from '@stemproof/ui'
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
  instrument,
}: { instrument?: string | null; invited?: boolean; invitation?: File | undefined; Connect?: typeof PayoutConnection } = {}) {
  const connected = useContext(ShareContext)
  const [session, setSession] = useState<KeySession | null>(null)
  const [showKeys, setShowKeys] = useState(!import.meta.env.STEMPROOF_SITE)
  const [showWallet, setShowWallet] = useState(false)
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
      {invited ? (
        <StudioHeading title={instrument ? 'You’ve been invited to play ' + instrument : 'You’ve been invited to play'}>
          <p>
            First, get on the team’s roster. This step gives no permission to use your recording. The producer
            will send a separate request for your price and terms. Returning musicians can choose Use existing
            to reopen their encrypted backup.
          </p>
          <div className="mt-3">
            <a href="#contributor" className="fc-btn fc-btn-secondary fc-btn-sm">
              Already have a request or offer?
              <IconArrowRight size={14} />
            </a>
          </div>
        </StudioHeading>
      ) : (
        session?.role !== 'editor' && (
          <MusicianReview
            session={session}
            invitation={invitation}
            onOpenKey={() => {
              setShowKeys(true)
              requestAnimationFrame(() =>
                document.getElementById('signing-setup')?.scrollIntoView({ block: 'start' }),
              )
            }}
          />
        )
      )}

      {!invited && session?.role === 'editor' && (
        <StudioHeading title="Editor signing key">
          <p>Share your public key with the producer for policy enrollment.</p>
        </StudioHeading>
      )}

      {!invited && (
        <div className="fc-band fc-band-tight" id="signing-setup" style={{ scrollMarginTop: 72 }}>
          <div className="sp-section-nav">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
                aria-expanded={showKeys || !!session}
                onClick={() => setShowKeys((v) => !v)}
              >
                <IconKey size={14} />
                {session ? 'Manage signing key' : 'Set up or unlock a signing key'}
                <IconChevronDown size={14} />
              </button>
              {import.meta.env.STEMPROOF_SITE && session?.role !== 'editor' && (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
                  aria-expanded={showWallet}
                  onClick={() => setShowWallet((v) => !v)}
                >
                  Check a test wallet or share public details
                  <IconChevronDown size={14} />
                </button>
              )}
            </div>
            <StatusBadge tone={session ? 'pass' : 'neutral'}>
              {session ? `Key unlocked (${session.role})` : 'Key locked'}
            </StatusBadge>
          </div>
        </div>
      )}

      {!invitation && (connected || (!invited && import.meta.env.STEMPROOF_SITE)) && (
        <nav className="project-shortcuts" aria-label="Related requests">
          {connected && (
            <a href="#team">
              Open encrypted team requests <IconArrowRight size={14} />
            </a>
          )}
          {!invited && import.meta.env.STEMPROOF_SITE && (
            <a href="#new">
              Prepare a request as a producer <IconArrowRight size={14} />
            </a>
          )}
        </nav>
      )}
      {invited ? keys : <div hidden={!showKeys && !session}>{keys}</div>}

      {!invited && import.meta.env.STEMPROOF_SITE && session?.role !== 'editor' && (
        <div hidden={!showWallet}>
          <Registration session={session} Connect={Connect} />
        </div>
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
