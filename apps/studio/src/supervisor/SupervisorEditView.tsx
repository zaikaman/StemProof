import { IconInfo } from '@stemproof/ui'
import { getLimits, type Session } from '../audio/arrange'
import type { usePicture } from '../timeline/Picture'
import type { useProject } from '../timeline/ProjectShelf'
import { RATE } from '../timeline/units'
import { Advice } from './Advice'
import { Media } from './Media'
import type { Cloud } from '../workspace/cloudFiles'

const button = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

export function SupervisorEditView({
  project,
  controls,
  send,
  instruction,
  agent,
  busy,
  locked,
  comparison,
  after,
  summary,
  onInstructionChange,
  onAgentChange,
  onSubmitChange,
  onSwitchAudio,
  onApplyComparison,
  onDiscardComparison,
  onSuggest,
}: {
  project: ReturnType<typeof useProject>
  controls: ReturnType<typeof usePicture> | undefined
  send: Cloud['supervisor'] | undefined
  instruction: string
  agent: boolean
  busy: boolean
  locked: boolean
  comparison: { description: string; base: Session; next: Session } | undefined
  after: boolean
  summary: string
  onInstructionChange: (value: string) => void
  onAgentChange: (checked: boolean) => void
  onSubmitChange: () => void
  onSwitchAudio: (after: boolean) => void
  onApplyComparison: () => void
  onDiscardComparison: () => void
  onSuggest: (text: string) => void
}) {
  if (!send) {
    return <p className="sv-empty-msg">Connect a wallet and sync the workspace to propose edits.</p>
  }
  if (!project.session.clips.length || project.session.sources.some((s) => !s.listing)) {
    return <p className="sv-empty-msg">Open a mix of catalog recordings to propose edits.</p>
  }
  return (
    <>
      <div className="sv-composer">
        <label className="sp-field">
          <span>Edit {project.name || 'this mix'}</span>
          <textarea
            className="sp-textarea"
            maxLength={1600}
            value={instruction}
            disabled={busy}
            onChange={(e) => onInstructionChange(e.target.value)}
            placeholder="Move clip 2 to 18 seconds and fade clip 1 out over two seconds."
          />
        </label>
        <div className="sv-composer-foot">
          <label className="sv-check-tile">
            <input
              type="checkbox"
              checked={agent}
              onChange={(e) => onAgentChange(e.target.checked)}
            />
            <span>Agent applies edits immediately</span>
          </label>
          <button
            className={primary}
            disabled={locked || busy || !instruction.trim()}
            onClick={onSubmitChange}
          >
            {agent ? 'Send clip details and apply' : 'Send clip details and preview'}
          </button>
        </div>
      </div>

      <div className="sv-accordions">
        <Advice session={project.session} send={send} />
        {controls && (
          <details className="sv-details">
            <summary>Picture cues and artwork</summary>
            <div className="sv-details-body">
              <Media
                key={controls.picture?.url ?? 'no-video'}
                controls={controls}
                send={send}
                suggest={onSuggest}
              />
            </div>
          </details>
        )}
        <details className="sv-details">
          <summary>What gets sent</summary>
          <div className="sv-details-body">
            <p className="sv-note">
              <IconInfo size={14} />
              <span>
                This request includes your instruction, clip names, start times, lengths and track levels. No audio is sent.
              </span>
            </p>
            <div className="sv-payload-list">
              {project.session.clips.map((c, i) => (
                <div className="sv-payload-row" key={i}>
                  <span className="sv-payload-idx">{i + 1}</span>
                  <span className="sv-payload-name">{project.session.sources[c.source]!.name.slice(0, 50)}</span>
                  <span className="sv-payload-metas">
                    <span className="sv-payload-meta">{c.start / RATE} s</span>
                    <span className="sv-payload-meta">{(c.to - c.from) / RATE} s long</span>
                    <span className="sv-payload-meta">
                      {Math.round((100 * project.session.tracks[c.track]!.gain) / getLimits().unity)}%
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </details>
      </div>

      {comparison && (
        <div className="sv-compare">
          <p>{comparison.description} · Same recordings and price</p>
          <div className="sv-row">
            <button className={button + ' sv-cut-btn'} aria-pressed={!after} onClick={() => onSwitchAudio(false)}>
              Current
            </button>
            <button className={button + ' sv-cut-btn'} aria-pressed={after} onClick={() => onSwitchAudio(true)}>
              Proposed
            </button>
            <button className={primary} disabled={locked || busy} onClick={onApplyComparison}>
              Apply edit
            </button>
            <button className={button} onClick={onDiscardComparison}>
              Discard
            </button>
          </div>
        </div>
      )}
      {summary && <p className="sv-status" role="status">{summary}</p>}
    </>
  )
}
