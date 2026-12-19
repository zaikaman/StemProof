import { useEffect, useState } from 'react'
import { IconArrowLeft, Select, StatusBadge, StudioHeading } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { parts, type Stem } from '../catalog/api'
import type { Project } from './store'

type Props = {
  project: Project
  missing: number[]
  catalog: Stem[]
  onReplace: (replacements: Record<number, Stem>) => Promise<void>
  onCancel: () => void
}

export function ProjectRecovery({ project, missing, catalog, onReplace, onCancel }: Props) {
  const [choices, setChoices] = useState<Record<number, string>>({})
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const needed = missing.filter((slot) => !catalog.some((stem) =>
    stem.id === project.stemIds[slot] && stem.grant.slot === slot && stem.active !== false))
  const selected = needed.map((slot) => catalog.find((stem) =>
    stem.id === choices[slot] && stem.grant.slot === slot && stem.active !== false))
  const ready = needed.length > 0 && selected.every(Boolean)
  useEffect(() => {
    setChoices({})
    fail('')
  }, [project.id, missing.join(',')])

  async function replace() {
    if (!ready) return
    const replacements: Record<number, Stem> = {}
    needed.forEach((slot, index) => {
      const stem = selected[index]
      if (stem) replacements[slot] = stem
    })
    wait(true)
    fail('')
    try { await onReplace(replacements) }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not replace the missing recording.') }
    finally { wait(false) }
  }

  return <>
    <StudioHeading title="Replace unavailable recordings" actions={
      <button type="button" className="fc-btn fc-btn-secondary" disabled={busy} onClick={onCancel}>
        <IconArrowLeft size={16} />Back to projects
      </button>
    }>
      <p>Keep every saved level, trim and clip, and replace only the recordings that are no longer available.</p>
    </StudioHeading>
    <section className="fc-band pw-recovery-panel" aria-label="Replace unavailable recordings">
      <div className="pw-recovery-head">
        <div>
          <h2>{project.title}</h2>
          <p className="sp-field-hint">Your draft and saved versions stay intact. Nothing is replaced until you confirm.</p>
        </div>
        <StatusBadge tone="warn">{needed.length === 1 ? '1 recording missing' : needed.length + ' recordings missing'}</StatusBadge>
      </div>
      <ul className="sg-grid pw-recovery-slots">
        {project.stemIds.map((id, slot) => {
          const current = catalog.find((stem) => stem.id === id && stem.grant.slot === slot && stem.active !== false)
          const options = catalog.filter((stem) => stem.active !== false && stem.grant.slot === slot &&
            !project.stemIds.some((existing, other) => other !== slot && existing === stem.id))
          const isMissing = needed.includes(slot)
          return <li key={slot} className={isMissing ? 'pw-recovery-slot pw-recovery-slot-missing' : 'pw-recovery-slot'}>
            <div className="pw-recovery-slot-top">
              {current ? <RecordingCover stem={current} /> : <span className="pw-recovery-blank" aria-hidden="true" />}
              <div>
                <strong>{parts[slot]}</strong>
                <p className="sp-field-hint">{current ? current.title + ' · ' + current.artistName
                  : 'Unavailable in the active catalog.'}</p>
              </div>
              <StatusBadge tone={isMissing ? 'fail' : 'pass'}>{isMissing ? 'Missing' : 'Ready'}</StatusBadge>
            </div>
            {isMissing && <>
              <label htmlFor={'pw-replace-' + slot}>Replace with a {parts[slot]?.toLowerCase() ?? 'track'} recording</label>
              {options.length ? <Select id={'pw-replace-' + slot} value={choices[slot] ?? ''}
                onChange={(e) => setChoices((prev) => ({ ...prev, [slot]: e.target.value }))}>
                <option value="">Choose an active {parts[slot] ?? 'track'} recording</option>
                {options.map((stem) => <option key={stem.id} value={stem.id}>{stem.title} · {stem.artistName}</option>)}
              </Select> : <p className="sp-alert sp-alert-warn">No active {parts[slot]?.toLowerCase() ?? 'track'} recording is available right now.
                Publish or restore one in the marketplace, then reload this project.</p>}
            </>}
          </li>
        })}
      </ul>
      {error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
      <div className="sg-row pw-recovery-actions">
        <button type="button" className="fc-btn fc-btn-primary" disabled={busy || !ready} onClick={() => void replace()}>
          {busy ? 'Replacing…' : needed.length === 1 ? 'Replace missing recording' : 'Replace missing recordings'}
        </button>
        <button type="button" className="fc-btn fc-btn-secondary" disabled={busy} onClick={onCancel}>Back to projects</button>
      </div>
      <p className="sp-field-hint">The replacement keeps its own signed permissions. Check the brief and permissions again before checkout.</p>
    </section>
  </>
}
