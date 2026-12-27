import type { RefObject } from 'react'
import { IconShieldCheck, IconSliders } from '@stemproof/ui'
import { Reference } from './Reference'

export function SupervisorDock({
  editing,
  composer,
  prompt,
  pending,
  busy,
  hasSend,
  referenceKey,
  activeAgent,
  payments,
  hasProject,
  onPromptChange,
  onSubmit,
  onRank,
  onTogglePayments,
  onStartEdit,
}: {
  editing: boolean
  composer: RefObject<HTMLTextAreaElement | null>
  prompt: string
  pending: string
  busy: boolean
  hasSend: boolean
  referenceKey: number
  activeAgent: boolean
  payments: boolean
  hasProject: boolean
  onPromptChange: (value: string) => void
  onSubmit: (prompt: string) => void
  onRank: (scores: Map<string, number> | undefined) => void
  onTogglePayments: () => void
  onStartEdit: () => void
}) {
  return (
    <div className="sv-dock" hidden={editing}>
      <div className="sv-console-card">
        <form onSubmit={e => { e.preventDefault(); onSubmit(prompt) }}>
          <textarea
            ref={composer}
            aria-label="Message Supervisor"
            maxLength={1600}
            rows={2}
            value={pending ? '' : prompt}
            readOnly={busy}
            placeholder="Describe a sound, ask a question or request a license…"
            onChange={e => onPromptChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                onSubmit(prompt)
              }
            }}
          />
          <div className="sv-tools">
            {hasSend && <Reference key={referenceKey} disabled={busy} rank={onRank} />}
            <button
              type="button"
              className={'sv-tool-chip' + (activeAgent ? ' is-armed' : '')}
              aria-label={activeAgent ? 'Agent active' : 'Agent budget'}
              title={activeAgent ? 'Agent active' : 'Agent budget'}
              aria-pressed={payments}
              onClick={onTogglePayments}
            >
              <IconShieldCheck size={14} />
              <span>{activeAgent ? 'Agent active' : 'Agent budget'}</span>
              {activeAgent && <span className="sv-live-dot" aria-hidden="true" />}
            </button>
            {hasProject && (
              <button
                type="button"
                className="sv-tool-chip"
                aria-label="Edit current mix"
                title="Edit current mix"
                disabled={busy}
                onClick={onStartEdit}
              >
                <IconSliders size={14} />
                <span>Edit current mix</span>
              </button>
            )}
            <button
              type="submit"
              className="sv-send-btn"
              disabled={busy || !prompt.trim()}
              aria-label="Send message"
            >
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5"/></svg>
            </button>
          </div>
        </form>
      </div>
      <p className="sv-disclaimer">History is saved locally. AI receives recent messages, preview details and the Studio track count.</p>
    </div>
  )
}
