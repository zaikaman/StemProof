import { useEffect, useState, type Ref } from 'react'
import { IconArrowLeft, IconLayers, Select, StatusBadge, StudioHeading } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { isPreviewOnly, parts, type Stem } from '../catalog/api'
import { formatXlm } from '../orders/money'
import type { Project } from './store'

type Props = {
  project: Project
  backRef: Ref<HTMLButtonElement>
  missing: number[]
  catalog: Stem[]
  onReplace: (replacements: Record<number, Stem>) => Promise<void>
  onCancel: () => void
}

export function ProjectRecovery({ project, missing, catalog, onReplace, onCancel, backRef }: Props) {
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
    <StudioHeading artwork="contour" title="Replace unavailable recordings" actions={
      <button ref={backRef} type="button" className="fc-btn fc-btn-secondary" disabled={busy} onClick={onCancel}>
        <IconArrowLeft size={16} />Back to projects
      </button>
    }>
      <p>Choose a new take for each missing part. Your other tracks keep their edits.</p>
    </StudioHeading>
    <section className="fc-band pw-recovery-panel" aria-label="Replace unavailable recordings">
      <div className="pw-recovery-head">
        <div>
          <h2>{project.title}</h2>
          <p className="sp-field-hint">Only the current draft changes when you confirm.</p>
        </div>
        <span className="sp-field-hint" role="status">{selected.filter(Boolean).length} of {needed.length} selected</span>
      </div>
      <ul className="pw-recovery-slots">
        {project.stemIds.map((id, slot) => {
          const current = catalog.find((stem) => stem.id === id && stem.grant.slot === slot && stem.active !== false)
          const options = catalog.filter((stem) => stem.active !== false && stem.grant.slot === slot &&
            !project.stemIds.some((existing, other) => other !== slot && existing === stem.id))
          const isMissing = needed.includes(slot)
          const chosen = options.find(stem => stem.id === choices[slot])
          const display = current ?? chosen
          return <li key={slot} className={isMissing ? 'pw-recovery-slot pw-recovery-slot-missing' : 'pw-recovery-slot'}>
            <div className="pw-recovery-slot-top">
              {display ? <RecordingCover stem={display} /> : <span className="pw-recovery-blank" aria-hidden="true"><IconLayers size={18}/></span>}
              <div>
                <strong>{parts[slot]}</strong>
                <p className="sp-field-hint">{display ? display.title + ' · ' + display.artistName : 'Recording unavailable'}</p>
                {chosen && <small>{isPreviewOnly(chosen) ? 'Preview only' : 'List price · ' + formatXlm(chosen.grant.minPrice) + ' XLM'}</small>}
              </div>
              <StatusBadge tone={chosen ? 'pass' : isMissing ? 'warn' : 'neutral'}>{chosen ? 'Selected' : isMissing ? 'Missing' : 'Unchanged'}</StatusBadge>
            </div>
            {isMissing && <div className="pw-replacement">
              <label htmlFor={'pw-replace-' + slot}>Replace with a {parts[slot]?.toLowerCase() ?? 'track'} recording</label>
              {options.length ? <Select disabled={busy} id={'pw-replace-' + slot} value={choices[slot] ?? ''}
                onChange={(e) => setChoices((prev) => ({ ...prev, [slot]: e.target.value }))}>
                <option value="">Choose an active {parts[slot] ?? 'track'} recording</option>
                {options.map((stem) => <option key={stem.id} value={stem.id}>{stem.title} · {stem.artistName}</option>)}
              </Select> : <p className="sp-alert sp-alert-warn">No active {parts[slot]?.toLowerCase() ?? 'track'} recording is available right now.
                Publish or restore one in the marketplace, then reload this project.</p>}
            </div>}
          </li>
        })}
      </ul>
      {error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
      <div className="sg-row pw-recovery-actions">
        <p className="sp-field-hint">Replacement recordings carry their own permissions. Review them before checkout.</p>
        <button type="button" className="fc-btn fc-btn-primary" disabled={busy || !ready} onClick={() => void replace()}>
          {busy ? 'Replacing…' : needed.length === 1 ? 'Replace missing recording' : 'Replace missing recordings'}
        </button>
      </div>
    </section>
  </>
}
