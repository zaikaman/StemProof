import { useState } from 'react'
import type { usePreview } from '@stemproof/ui/preview'
import { instruments, studioCopy } from './chapters'

export function Session({ music }: { music: ReturnType<typeof usePreview> }) {
  const [scoring, setScoring] = useState(false)
  return (
    <>
      <h2>{scoring ? 'Score to picture.' : 'Build the score.'}</h2>
      {import.meta.env.STEMPROOF_SITE && (
        <div className="session-options" role="group" aria-label="Production workflow">
          <button aria-pressed={!scoring} onClick={() => setScoring(false)}>Discovery</button>
          <button aria-pressed={scoring} onClick={() => setScoring(true)}>Video scoring</button>
        </div>
      )}
      <p aria-live="polite">
        {scoring ? studioCopy.score : studioCopy.match}
        {import.meta.env.STEMPROOF_SITE && (
          <> <a href={scoring ? '#studio' : '#marketplace'}>{scoring ? 'Open Studio' : 'Marketplace'}</a></>
        )}
      </p>
      {instruments.map((name, i) => (
        <button
          key={name}
          className="part"
          aria-pressed={music.solo === i}
          onClick={() => music.audition(i)}
        >
          {name}
          <span>{music.solo === i ? 'Full mix' : 'Solo'}</span>
        </button>
      ))}
    </>
  )
}

export type DeliveryMode = 'review' | 'production' | 'listening'

export function Handoff({ mode, onChange }: { mode: DeliveryMode; onChange: (mode: DeliveryMode) => void }) {
  return (
    <>
      <h2>Which copy goes out?</h2>
      <p aria-live="polite">{studioCopy[mode]}</p>
      <div className="session-options" role="group" aria-label="Client handoff">
        <button aria-pressed={mode === 'review'} onClick={() => onChange('review')}>Review link</button>
        <button aria-pressed={mode === 'production'} onClick={() => onChange('production')}>Production</button>
        <button aria-pressed={mode === 'listening'} onClick={() => onChange('listening')}>Listening</button>
      </div>
    </>
  )
}
