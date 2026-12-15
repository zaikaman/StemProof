import { useState } from 'react'
import { SoundField } from '@stemproof/ui'
import { KeyManager } from './keys/KeyManager'
import type { KeySession } from './keys/session'
import { MusicianReview } from './offers/MusicianReview'

export function Contributor() {
  const [session, setSession] = useState<KeySession | null>(null)
  return (
    <>
      <KeyManager onSession={setSession} />
      {!session && <SoundField scene="keys" />}
      {session?.role === 'musician' && <MusicianReview key={session.publicKey} session={session} />}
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
