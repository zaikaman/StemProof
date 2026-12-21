import { useRef, useState } from 'react'
import { reviewRequest, reviewStatus, type Feedback } from './clientReviews'
import { Pagination, usePagination } from './Pagination'

export function saveEvidence(name: string, data: BlobPart, type: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export function ExportPair({
  name,
  value,
  title,
  lines,
}: {
  name: string
  value: unknown
  title: string
  lines: string[]
}) {
  const [busy, set] = useState(false)
  const [error, fail] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const json = JSON.stringify(value, null, 2)
  async function pdf() {
    set(true)
    fail('')
    const current = button.current
    try {
      const { evidencePdf } = await import('./evidencePdf')
      const bytes = await evidencePdf(title, name, lines)
      if (current?.isConnected && current.dataset.export === name)
        saveEvidence(name + '.pdf', new Uint8Array(bytes), 'application/pdf')
    } catch {
      fail('Could not create PDF. Save JSON or retry.')
    } finally {
      set(false)
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className="fc-btn fc-btn-sm fc-btn-secondary"
        onClick={() => saveEvidence(name + '.json', json, 'application/json')}
      >
        Save JSON
      </button>
      <button
        type="button"
        ref={button}
        data-export={name}
        disabled={busy}
        className="fc-btn fc-btn-sm fc-btn-secondary"
        onClick={pdf}
      >
        {busy ? 'Preparing PDF' : 'Save PDF'}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

function HistoryVersionEntries({
  version: v,
  prior,
  entries,
}: {
  version: Feedback['versions'][number]
  prior: Feedback['versions'][number] | undefined
  entries: { date: string; id: string; content: React.ReactNode }[]
}) {
  const paged = usePagination(entries, { defaultPageSize: 10, resetKey: v.id })
  return (
    <section>
      <h4>
        V{v.versionNumber} · {v.label} · {v.durationSeconds.toFixed(1)} s
      </h4>
      {prior && prior.durationSeconds !== v.durationSeconds && (
        <p>Previous length · {prior.durationSeconds.toFixed(1)} s</p>
      )}
      {v.notes && <p>Producer note · {v.notes}</p>}
      {paged.items.map((x) => (
        <div key={x.id}>
          <time>{new Date(x.date).toLocaleString()}</time> · {x.content}
        </div>
      ))}
      <Pagination
        compact
        page={paged.page}
        pageSize={paged.pageSize}
        totalItems={paged.totalItems}
        onPageChange={paged.setPage}
        label={`V${v.versionNumber} history pagination`}
        itemLabel={['entry', 'entries']}
      />
    </section>
  )
}

export function ReviewHistory({
  review: r,
  token,
  jump,
}: {
  review: Feedback
  token?: string
  jump?: ((id: string, time: number) => void) | undefined
}) {
  const [error, fail] = useState('')
  const current = r.decisions?.at(-1)
  return (
    <div style={{ overflowWrap: 'anywhere' }}>
      <p>Current decision · {reviewStatus[r.status]} · Names are self-reported.</p>
      {r.versions.map((v, i) => {
        const prior = r.versions[i - 1]
        const entries = [
          ...(r.decisions ?? [])
            .filter((d) => d.versionId === v.id)
            .map((d) => ({
              date: d.decidedAt,
              id: d.receipt?.decisionId ?? d.decidedAt,
              content: (
                <>
                  <strong>{reviewStatus[d.status]}</strong> · {d.authorName} · {d.note}
                  {d.receipt ? (
                    <>
                      <ExportPair
                        title="StemProof / Review decision"
                        name={'decision-' + d.receipt.decisionId}
                        value={d.receipt}
                        lines={[
                          'Keep the matching signed JSON for verification. This is a reading copy.',
                          reviewStatus[d.status] + ' / ' + d.decidedAt,
                          'Self-reported name: ' + d.authorName,
                          'Note: ' + d.note,
                          ...Object.entries(d.receipt.event)
                            .filter(([k]) => !['authorName', 'note', 'decision'].includes(k))
                            .map(([k, x]) => k + ': ' + (x ?? 'Unavailable')),
                          'Service key: ' + d.receipt.keyId,
                          'Decision ID: ' + d.receipt.decisionId,
                          'Applies to the preview only. Later decisions may exist.',
                        ]}
                      />
                      {token && r.previewAllowed && d === current && d.status === 'approved' && (
                        <button
                          className="fc-btn fc-btn-sm fc-btn-secondary"
                          onClick={async () => {
                            fail('')
                            try {
                              const response = await reviewRequest(token, '/previews/' + d.receipt!.event.requestId)
                              saveEvidence(
                                'decision-' + d.receipt!.decisionId + '.wav',
                                await response.blob(),
                                'audio/wav',
                              )
                            } catch {
                              fail('Preview unavailable. Reload the review or save just the receipt.')
                            }
                          }}
                        >
                          Save approved preview
                        </button>
                      )}
                    </>
                  ) : (
                    <span> · Unsigned history</span>
                  )}
                </>
              ),
            })),
          ...r.comments
            .filter((c) => c.versionId === v.id)
            .map((c) => ({
              date: c.createdAt,
              id: c.id,
              content: (
                <>
                  {c.replyTo ? 'Reply · ' : ''}
                  {c.authorName} · {c.body} {c.resolved ? ' · Resolved' : ''}
                  {jump && (
                    <button
                      className="fc-btn fc-btn-sm fc-btn-secondary"
                      onClick={() => jump(v.id, c.timestampMs / 1000)}
                    >
                      Go to {(c.timestampMs / 1000).toFixed(1)} s
                    </button>
                  )}
                </>
              ),
            })),
        ].sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id))
        return (
          <HistoryVersionEntries key={v.id} version={v} prior={prior} entries={entries} />
        )
      })}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
export function PreviewPermission({ allowed, set }: { allowed: boolean; set: (value: boolean) => void }) {
  return (
    <div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input type="checkbox" checked={allowed} onChange={(e) => set(e.target.checked)} /> Allow export of the
        approved preview
      </label>
      <p className="sp-field-hint">
        This setting only controls preview export. Playback sends audio to the browser. Signed receipts and saved files remain usable after expiry or revocation.
      </p>
    </div>
  )
}
