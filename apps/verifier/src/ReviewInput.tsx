import { useState } from 'react'
import type { Slot } from './files'
import type { Selection } from './session'
import { StatusWord } from './Findings'

export function ReviewInput({ slot, session }: { slot: Slot; session: Selection }) {
  const [over, drag] = useState(false)
  const key = `wav-${slot}` as const
  const sidecar = `backup-${slot}` as const
  const file = session.files[key]
  const state = session.reviews[slot]
  const result = state && 'result' in state ? state.result : undefined
  const structure = result?.report.findings.filter(f => f.check === 'structure') ?? []
  const missing = structure.some(f => f.reason === 'EVIDENCE_MISSING')
  const unsupported = structure.some(f => f.reason === 'UNSUPPORTED_VERSION')
  const label = 'Master ' + slot.toUpperCase()
  return <div className={'drop' + (over ? ' over' : '')}
    onDragOver={e => { e.preventDefault(); drag(true) }}
    onDragLeave={() => drag(false)}
    onDrop={e => {
      e.preventDefault()
      drag(false)
      const f = e.dataTransfer.files[0]
      if (f && e.dataTransfer.files.length === 1) session.select(key, f)
    }}>
    <div className="flex gap-2 items-center">
      <label className="picker grow">
        <input className="sr-only" type="file" data-testid={key} aria-label={label}
          onChange={e => { if (e.target.files?.[0]) session.select(key, e.target.files[0]); e.target.value = '' }}/>
        <span>{file ? label : slot === 'a' ? 'Open WAV' : 'Compare WAV'}</span>
        <bdi className="filename">{file?.name}</bdi>
        <span aria-hidden="true">{file ? '↺' : '+'}</span>
      </label>
      {file && <button className="remove" aria-label={(result ? 'Remove ' : 'Cancel ') + label}
        onClick={() => session.select(key)}>×</button>}
    </div>
    {file && !session.error && !result && (state && 'error' in state
      ? <p role="alert">{state.error}</p>
      : <p role="status">Checking {label}…</p>)}
    {result && <div role="status" data-testid={'status-' + slot}>
      <StatusWord status={result.report.overall}/>
      {missing && ' · Evidence missing'}
      {unsupported && ' · Unsupported version'}
    </div>}
    {(session.files[sidecar] || result?.audio) && <div className="backup flex items-center gap-2">
      <label className="picker grow">
        <input type="file" className="sr-only" data-testid={sidecar} aria-label={label + ' backup'}
          onChange={e => { if (e.target.files?.[0]) session.select(sidecar, e.target.files[0]); e.target.value = '' }}/>
        <span>{session.files[sidecar] ? 'Replace backup' : 'Add .stpf backup'}</span>
        <bdi className="filename">{session.files[sidecar]?.name}</bdi>
      </label>
      {session.files[sidecar] && <button aria-label={'Remove ' + label + ' backup'} onClick={() => session.select(sidecar)}>×</button>}
    </div>}
  </div>
}
