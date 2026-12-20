import { reviewKey, saveReview } from './reviewCache'
import { useState } from 'react'
import { ReviewHistory, type ProducerReview } from '@stemproof/ui'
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
    ...decisions.map(d=>({date:d.decidedAt})),
    ...r.comments.map(c=>({date:c.createdAt})),
  ].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))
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
      {open && <ReviewHistory review={r} jump={jump && r.versions.length===1?(_,t)=>jump(t):undefined}/>}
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
