import { useState } from 'react'
import { Mark } from '@stemproof/ui/site'
import { IconUpload, IconX, LoadingNote, SoundField, StatusBadge } from '@stemproof/ui'
import type { Slot } from './files'
import type { Selection } from './session'

export function ReviewInput({
  slot,
  session,
  active,
  opening,
}: {
  opening?: boolean
  slot: Slot
  session: Selection
  active?: boolean | undefined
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

  const picker = (
    <input
      className="sr-only"
      type="file"
      data-testid={key}
      aria-label={opening
        ? 'Open WAV, ' + label
        : file
          ? 'Replace ' + label
          : (slot === 'a' ? 'Open WAV' : 'Compare WAV') + ', ' + label}
      accept=".wav,.flac,audio/wav,audio/flac"
      onChange={(e) => {
        if (e.target.files?.[0]) session.select(key, e.target.files[0])
        e.target.value = ''
      }}
    />
  )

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
        if (!f || e.dataTransfer.files.length !== 1) return
        if (/\.stpf$/i.test(f.name)) {
          e.stopPropagation()
          session.select(sidecar, f)
        } else if (!/\.(spteam|json|toml)$/i.test(f.name)) {
          e.stopPropagation()
          session.select(key, f)
        }
      }}
    >
      {opening ? (
        <SoundField scene="mix">
          <label className={over ? 'record-drop over' : 'record-drop'}>
            {picker}
            <span className="record-disc" aria-hidden="true">
              <Mark />
            </span>
            <span className="record-caption">
              <span className="fc-btn fc-btn-primary fc-btn-sm">Open WAV</span>
            </span>
          </label>
        </SoundField>
      ) : (
        <div className="master-slot-head">
          <span className="master-art" aria-hidden="true">
            {slot.toUpperCase()}
          </span>
          <div className="master-slot-info">
            <span className="master-slot-title">
              {label}
              <StatusBadge tone="neutral">{file ? session.source(key) : 'Delivery'}</StatusBadge>
            </span>
            <span className="master-slot-file">
              {file ? (
                <bdi className="sp-mono">{file.name}</bdi>
              ) : slot === 'a' ? (
                'Primary WAV'
              ) : (
                'Compare WAV'
              )}
            </span>
          </div>

          <div className="master-slot-actions">
            <label
              className={`fc-btn ${slot === 'a' && !file ? 'fc-btn-primary' : 'fc-btn-secondary'} fc-btn-sm relative`}
            >
              {picker}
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
      )}

      {file &&
        !session.error &&
        !result &&
        (state && 'error' in state ? (
          <p role="alert" className="sp-alert sp-alert-fail mt-2">
            {state.error}
          </p>
        ) : session.paused ? (
          <p role="status" className="sp-field-hint mt-2">
            Review paused. Choose a valid campaign or review files.
          </p>
        ) : (
          <LoadingNote as="p" compact className="mt-2" label={'Checking ' + label + '…'} />
        ))}

      {(missing || unsupported) && (
        <p className="sp-field-hint mt-2" role="status">
          {missing ? 'Evidence missing' : 'Unsupported version'}
        </p>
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
                ? 'Replace private evidence backup'
                : missing
                  ? 'Add private evidence backup'
                  : 'Add private evidence backup (optional)'}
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
