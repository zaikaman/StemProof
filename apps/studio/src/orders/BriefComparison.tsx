import { formatUtcSeconds, utcInputToUnixSeconds } from '@stemproof/ui'
import { briefNames } from '../offers/brief'
import type { Project } from './project'

export function BriefComparison({
  project,
  title,
  time,
  needsReview,
  accept,
  cancel,
}: {
  project: Project
  title: string
  time: string
  needsReview: boolean
  accept: () => void
  cancel: () => void
}) {
  const brief = project.pendingBrief ?? project.confirmedBrief
  if (!brief) return null
  if (!needsReview)
    return (
      <p className="room-note" role="status">
        Using <bdi>{brief.label}</bdi> · {formatUtcSeconds(brief.useAt)}. You selected these details. Confirm
        the source with your client separately.
      </p>
    )
  const names = briefNames(brief)
  const rows = [
    ['Campaign', title.trim(), names.project],
    ['Client', project.people?.client.trim() ?? '', names.client],
    [
      'Intended use',
      time ? formatUtcSeconds(utcInputToUnixSeconds(time)) : '',
      formatUtcSeconds(brief.useAt),
    ],
    ['Campaign ID', project.campaignId, brief.campaignId],
    ['Client ID', project.recipientId, brief.recipientId],
  ] as const
  const conflict = rows.slice(0, 2).some(([, a, b]) => a && a !== b)
  return (
    <section className="sp-card-subtle mt-4 brief-compare">
      <h3 role="alert">
        {conflict
          ? 'The campaign or client differs'
          : project.pendingBrief
            ? 'Compare the client brief'
            : 'Project details changed'}
      </h3>
      <p>
        Check the original with your client. Using this brief replaces the highlighted details in your
        invitations.
      </p>
      {!names.client && (
        <p>
          This label has no separate client. The client name will be cleared. Ask for a new brief if you need
          it shown.
        </p>
      )}
      <table className="sp-table">
        <thead>
          <tr>
            <th>Detail</th>
            <th>Your project</th>
            <th>Client brief</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a, b], i) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {[a, b].map((value, j) => (
                <td key={j} className={a !== b && j ? 'changed-value' : ''}>
                  {i < 3 ? (
                    <bdi>{value || 'Unspecified'}</bdi>
                  ) : (
                    <details>
                      <summary>{value.slice(0, 8)}…</summary>
                      <code>{value}</code>
                    </details>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-3 flex-wrap">
        <button type="button" className="fc-btn fc-btn-primary" onClick={accept}>
          Use brief details
        </button>
        {project.pendingBrief && (
          <button type="button" className="fc-btn fc-btn-secondary" onClick={cancel}>
            Discard import
          </button>
        )}
      </div>
    </section>
  )
}
