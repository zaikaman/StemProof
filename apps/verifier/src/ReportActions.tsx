import { useState, type RefObject } from 'react'
import type { Slot } from './files'
import type { Review } from './types'
import { isVerified, original } from './report/originals'
import { createPdf } from './report/pdf'
import { stems } from './Payments'

function download(name: string, type: string, bytes: BlobPart) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type }))
  link.download = name
  try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(link.href), 30_000) }
}

export function ReportActions({ review, slot, run }: { review: Review; slot: Slot; run: RefObject<number> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { report, manifest } = review
  const name = 'review-' + slot + '-' + report.overall
  const pdf = async () => {
    const id = run.current
    setBusy(true)
    setError('')
    try {
      const data = await createPdf({ report, manifest })
      if (run.current === id) download(name + '.pdf', 'application/pdf', data)
    } catch {
      if (run.current === id) setError('PDF creation failed. Try again or save JSON.')
    } finally {
      if (run.current === id) setBusy(false)
    }
  }
  return <div className="downloads">
    <button className="solid" data-testid={'pdf-' + slot} disabled={busy} onClick={pdf}>{busy ? 'Preparing…' : 'Save PDF'}</button>
    <button data-testid={'json-' + slot} onClick={() => download(name + '.json', 'application/json', JSON.stringify(report, null, 2))}>Save JSON</button>
    {error && <span role="alert">{error}</span>}
    {manifest && <div className="flex flex-wrap gap-4 w-full">Originals
      {manifest.privateTerms.map((grant, i) => <button key={i} data-testid={`original-${slot}-${i}`}
        onClick={() => {
          const file = original(i, grant.agreement, isVerified(report, i))
          download(file.name, 'text/plain;charset=utf-8', file.bytes)
        }}>{stems[i]}{!isVerified(report, i) && ' (unverified)'} ↓</button>)}
    </div>}
  </div>
}
