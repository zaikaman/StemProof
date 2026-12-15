import { useState } from 'react'
import { IconUpload, IconX } from '@stemproof/ui'
import type { Slot } from './files'
import type { Selection } from './session'
import { StatusWord } from './Findings'

export function ReviewInput({
  slot,
  session,
  active,
  onSelect,
}: {
  slot: Slot
  session: Selection
  active?: boolean | undefined
  onSelect?: (() => void) | undefined
}) {
  const [over, drag] = useState(false)
  const key = `wav-${slot}` as const
  const sidecar = `backup-${slot}` as const
  const file = session.files[key]
  const state = session.reviews[slot]
  const result = state && 'result' in state ? state.result : undefined
  const structure = result?.report.findings.filter((f) => f.check === 'structure') ?? []
  const missing = structure.some((f) => f.reason === 'EVIDENCE_MISSING')
  const unsupported = structure.some((f) => f.reason === 'UNSUPPORTED_VERSION')
  const label = 'Master ' + slot.toUpperCase()

  return (
    <div
      className={'drop master-slot' + (over ? ' over' : '') + (active ? ' active' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        drag(true)
      }}
      onDragLeave={() => drag(false)}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        const f = e.dataTransfer.files[0]
        if (f && !/\.spcheck$/i.test(f.name) && e.dataTransfer.files.length === 1) session.select(key, f)
      }}
    >
      <div className="master-slot-head">
        <span className="master-art" aria-hidden="true">
          {slot.toUpperCase()}
        </span>
        <div className="master-slot-info">
          <span className="master-slot-title">{label}</span>
          <span className="master-slot-file">
            {file ? <bdi className="sp-mono">{file.name}</bdi> : slot === 'a' ? 'Primary WAV' : 'Compare WAV'}
          </span>
        </div>

        <div className="master-slot-actions">
          <label
            className={`fc-btn ${slot === 'a' && !file ? 'fc-btn-primary' : 'fc-btn-secondary'} fc-btn-sm relative`}
          >
            <input
              id={slot === 'a' ? 'primary-master' : undefined}
              className="sr-only"
              type="file"
              data-testid={key}
              aria-label={label}
              accept=".wav,audio/wav"
              onChange={(e) => {
                if (e.target.files?.[0]) session.select(key, e.target.files[0])
                e.target.value = ''
              }}
            />
            <IconUpload size={13} />
            <span>{file ? 'Replace' : slot === 'a' ? 'Open WAV' : 'Compare WAV'}</span>
          </label>
          {file && (
            <button
              type="button"
              className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
              aria-label={(result ? 'Remove ' : 'Cancel ') + label}
              onClick={() => session.select(key)}
            >
              <IconX size={14} />
            </button>
          )}
        </div>
      </div>

      {file &&
        !session.error &&
        !result &&
        (state && 'error' in state ? (
          <p role="alert" className="sp-alert sp-alert-fail mt-2">
            {state.error}
          </p>
        ) : (
          <p role="status" className="sp-field-hint mt-2">
            Checking {label}…
          </p>
        ))}

      {result && (
        <div
          className={'master-slot-status' + (!onSelect && !missing && !unsupported ? ' sr-only' : '')}
          role="status"
          data-testid={'status-' + slot}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <StatusWord status={result.report.overall} />
            {missing && <span className="sp-field-hint">· Evidence missing</span>}
            {unsupported && <span className="sp-field-hint">· Unsupported version</span>}
          </div>
          {onSelect && !active && (
            <button type="button" className="sp-link-btn" onClick={onSelect}>
              Inspect
            </button>
          )}
        </div>
      )}

      {(session.files[sidecar] || missing || result?.audio) && (
        <div className="backup-row">
          <label className="sp-link-btn backup-pick relative">
            <input
              type="file"
              className="sr-only"
              data-testid={sidecar}
              aria-label={label + ' backup'}
              accept=".stpf"
              onChange={(e) => {
                if (e.target.files?.[0]) session.select(sidecar, e.target.files[0])
                e.target.value = ''
              }}
            />
            <span>
              {session.files[sidecar]
                ? 'Replace evidence backup'
                : missing
                  ? 'Add evidence backup'
                  : 'Add backup (optional)'}
            </span>
          </label>
          {session.files[sidecar] && (
            <div className="flex items-center gap-1 min-w-0">
              <bdi className="sp-mono text-xs truncate">{session.files[sidecar]?.name}</bdi>
              <button
                type="button"
                className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                aria-label={'Remove ' + label + ' backup'}
                onClick={() => session.select(sidecar)}
              >
                <IconX size={12} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
