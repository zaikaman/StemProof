import { useState, type RefObject } from 'react'
import { ActionDialog, IconDownload, Spinner } from '@stemproof/ui'
import type { Slot } from './files'
import type { Review } from './types'
import { isVerified, original } from './report/originals'
import { stems } from './Payments'

function download(name: string, type: string, bytes: BlobPart) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type }))
  link.download = name
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
  }
}

export function ReportActions({
  review,
  slot,
  run,
  example,
  inputSummary,
  redacted = false,
}: {
  inputSummary?: string
  example?: boolean
  redacted?: boolean
  review: Review
  slot: Slot
  run: RefObject<number>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { report, manifest } = review
  const name = (example ? 'example-testnet-' : '') + 'review-' + slot + '-' + report.overall

  // Private reports reproduce all three agreements. A single withheld
  // handoff blocks the entire private report, including individual originals.
  const privateReport =
    !redacted &&
    manifest?.privateTerms.length === 3 &&
    manifest.privateTerms.every((term) => (term.flags & 3) === 3 && term.flags < 128) &&
    !report.findings.some((f) => f.reason === 'RECIPIENT_MISMATCH')
  // Current multitrack reports contain payment findings but no private agreements.
  const canExportPdf = privateReport || (!redacted && !manifest && report.schema === 'stemproof/review/2')
  const pdf = async () => {
    if (!canExportPdf) return
    const id = run.current
    setBusy(true)
    setError('')
    try {
      const { createPdf } = await import('./report/pdf')
      const data = await createPdf({ report, manifest }, example ? 'Example purchase and example review files.' : inputSummary)
      if (run.current === id) download(name + '.pdf', 'application/pdf', data)
    } catch {
      if (run.current === id) setError('PDF creation failed. Try JSON.')
    } finally {
      if (run.current === id) setBusy(false)
    }
  }

  return (
    <div className="downloads">
      <p className="sp-field-hint">
        {privateReport
          ? 'PDFs can contain private agreements. JSON omits agreement text.'
          : 'Only the report without agreement text is available.'}
      </p>
      <div className="flex flex-wrap gap-2 items-center">
        {canExportPdf && (
          <button
            type="button"
            className={
              'fc-btn fc-btn-sm ' +
              (example && report.overall !== 'pass' ? 'fc-btn-secondary' : 'fc-btn-primary')
            }
            data-testid={'pdf-' + slot}
            disabled={busy}
            onClick={pdf}
          >
            {busy ? <Spinner size={13} /> : <IconDownload size={13} />}
            <span>
              {busy
                ? 'Preparing…'
                : example && report.overall === 'pass'
                  ? 'Download matching report · Master ' + slot.toUpperCase()
                  : 'Save PDF'}
            </span>
          </button>
        )}
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          data-testid={'json-' + slot}
          onClick={() => download(name + '.json', 'application/json', JSON.stringify(report, null, 2))}
        >
          Save JSON
        </button>
        {error && (
          <span role="alert" className="sp-alert sp-alert-fail">
            {error}
          </span>
        )}
        {privateReport && manifest && (
          <ActionDialog
            label="Save agreements"
            title="Original agreements"
            description="Download each musician’s text file. Share only with the licensed recipient."
          >
            <div className="action-list">
              {manifest.privateTerms.map((grant, i) => (
                <button
                  key={i}
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  data-testid={`original-${slot}-${i}`}
                  onClick={() => {
                    const file = original(i, grant.agreement, isVerified(report, i))
                    download(file.name, 'text/plain;charset=utf-8', file.bytes)
                  }}
                >
                  <IconDownload size={14} /> {stems[i]}
                  {!isVerified(report, i) && ' (unverified)'}
                </button>
              ))}
            </div>
          </ActionDialog>
        )}
      </div>
    </div>
  )
}
