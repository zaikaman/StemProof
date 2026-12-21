import { useState } from 'react'
import { IconDownload, IconInfo } from '@stemproof/ui'
import { download } from './campaign'
import type { Report } from './types'

type Candidate = { name: string; frames?: number; report?: Report }
export type Request = { label: string; frames: number; editionDigest: string; approval: string }

export function DeliverySpec({ rows, campaign }: { rows: Candidate[]; campaign: object }) {
  const [error, fail] = useState('')
  const candidates = new Map<string, Candidate>()
  for (const row of rows) {
    const digest = row.report?.context.editionDigest
    if (row.frames && digest && row.report?.overall === 'pass' && !candidates.has(digest))
      candidates.set(digest, row)
  }
  if (!candidates.size) return null
  return (
    <details className="delivery-spec">
      <summary className="delivery-spec-summary">
        <span>Choose editions for delivery</span>
        <span className="delivery-spec-count">
          {candidates.size} {candidates.size === 1 ? 'edition' : 'editions'}
        </span>
      </summary>
      <form
        onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const editions: Request[] = []
          for (const [editionDigest, row] of candidates) {
            const approval = String(data.get(editionDigest))
            if (approval === 'omit') continue
            const label = String(data.get(editionDigest + '-label')).trim()
            if (!label || /\p{Cc}/u.test(label) || editions.some(e => e.label === label))
              return fail('Give each requested edition a unique name.')
            const frames = Math.round(Number(data.get(editionDigest + '-seconds')) * 48000)
            if (!Number.isSafeInteger(frames) || frames < 1 || frames > 120 * 48000)
              return fail('Enter a duration between one frame and 120 seconds.')
            editions.push({ label, editionDigest, frames, approval })
          }
          if (!editions.length || editions.length > 64) return fail('Select between 1 and 64 editions.')
          fail('')
          const json = JSON.stringify({ ...campaign, schema: 'stemproof/brief/2', editions }, null, 2)
          download(new Blob([json], { type: 'application/json' }), 'delivery-brief.json')
        }}
      >
        <p className="delivery-spec-note">
          <IconInfo size={14} />
          <span>
            Review the audio first. Only passing editions are listed, once per signed version. Send this specification
            independently and load it as the brief to check delivery. Approval records your choice in this file; a live
            decision always needs review offline.
          </span>
        </p>
        <div className="delivery-spec-list">
          {Array.from(candidates, ([digest, row]) => (
            <fieldset className="delivery-spec-card" key={digest}>
              <legend>
                <strong>{row.name}</strong>
                <code>{digest.slice(0, 12)}</code>
              </legend>
              <label>
                <span>Edition name</span>
                <input
                  className="sp-input"
                  name={digest + '-label'}
                  maxLength={120}
                  defaultValue={row.name.replace(/\.wav$/i, '').slice(0, 120)}
                />
              </label>
              <label>
                <span>Required seconds</span>
                <input
                  className="sp-input delivery-spec-mono"
                  name={digest + '-seconds'}
                  type="number"
                  step="any"
                  defaultValue={Number((row.frames! / 48000).toFixed(6))}
                />
              </label>
              <label>
                <span>Approval</span>
                <select className="sp-input" name={digest} defaultValue="omit">
                  <option value="omit">Exclude</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approve for delivery</option>
                  <option value="changesRequested">Changes requested</option>
                  <option value="currentRequired">Require live decision</option>
                </select>
              </label>
            </fieldset>
          ))}
        </div>
        {error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
        <div className="delivery-spec-foot">
          <button className="fc-btn fc-btn-primary fc-btn-sm">
            <IconDownload size={14} />
            Download delivery brief
          </button>
        </div>
      </form>
    </details>
  )
}
