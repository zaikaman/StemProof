import { reviewKey, saveReview } from './reviewCache'
import { useState } from 'react'
import { reviewStatus, type ProducerReview } from '@stemproof/ui'
import { download, enc } from '../catalog/api'

function seen(key: string) {
  try {
    return Number(localStorage.getItem(reviewKey(key))) || 0
  } catch {
    return 0
  }
}
export function Activity({
  review: r,
  jump,
}: {
  review: ProducerReview
  jump?: ((seconds: number) => void) | undefined
}) {
  const key = 'read-' + r.id
  const [open, expand] = useState(false)
  const [read, mark] = useState(() => seen(key))
  const decisions = r.decisions ?? []
  const events = [
    ...decisions.map((d) => ({
      date: d.decidedAt,
      seconds: undefined,
      author: d.authorName,
      version: d.versionId,
      text: reviewStatus[d.status] + ' ' + d.note,
    })),
    ...r.comments.map((c) => ({
      date: c.createdAt,
      seconds: c.timestampMs / 1000,
      author: c.authorName,
      version: c.versionId,
      text: (c.resolved ? 'Resolved · ' : '') + (c.timestampMs / 1000).toFixed(1) + ' s · ' + c.body,
    })),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const count = events.filter((e) => Date.parse(e.date) > read).length
  if (!events.length) return null
  return (
    <details
      className="ar-filters"
      onToggle={(e) => {
        expand(e.currentTarget.open)
        if (!e.currentTarget.open) return
        const date = Date.parse(events[0]!.date)
        mark(date)
        try {
          saveReview(key, String(date))
        } catch {
          /* Session-only read marker. */
        }
      }}
    >
      <summary>Review activity · {count ? count + ' unread' : events.length + ' entries'}</summary>
      <p className="sp-field-hint">Informal feedback. Reviewer names are self-reported.</p>
      {open &&
        events.map((event, i) => (
          <p key={i}>
            <b>
              {r.versions.find((v) => v.id === event.version)?.label} · {event.author}
            </b>{' '}
            · {new Date(event.date).toLocaleString()}
            <br />
            {event.text}
            {jump && event.seconds !== undefined && (
              <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => jump(event.seconds!)}>
                Go to {event.seconds.toFixed(1)} s
              </button>
            )}
          </p>
        ))}
      <button
        className="fc-btn fc-btn-sm fc-btn-secondary"
        onClick={() =>
          download(
            'feedback-' + r.id + '.json',
            enc({
              project: r.projectTitle,
              campaign: r.campaignLabel,
              versions: r.versions,
              decisions,
              comments: r.comments,
              identity: 'Self-reported',
            }),
          )
        }
      >
        Export review summary
      </button>
    </details>
  )
}
