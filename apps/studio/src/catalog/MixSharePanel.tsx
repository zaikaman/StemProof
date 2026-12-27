import type { ReactNode } from 'react'
import { PreviewPermission, type ReviewLink } from '@stemproof/ui'
import { duration, type Session } from '../audio/arrange'
import { Overview } from '../timeline/Overview'

const primary = 'fc-btn fc-btn-primary'

export function MixSharePanel({
  session,
  projectName,
  previewAllowed,
  setPreviewAllowed,
  link,
  draft,
  onCreateLink,
  activity,
}: {
  session: Session
  projectName: string
  previewAllowed: boolean
  setPreviewAllowed: (allowed: boolean) => void
  link: ReviewLink | undefined
  draft: string
  onCreateLink: () => void
  activity: ReactNode
}) {
  return (
    <>
      <div className="ar-project-title">
        <Overview session={session} />
        <div className="ar-track">
          <strong>{projectName}</strong>
          <span>
            {session.tracks.length} {session.tracks.length === 1 ? 'channel' : 'channels'}{' '}
            · {(duration(session) / 48000).toFixed(2)} s · Private draft
          </span>
        </div>
      </div>
      <p>
        Share only with permission. This uploads the stereo draft, including local tracks,
        for 72 hours. The review excludes private backups and licenses.
      </p>
      {!link ? (
        <PreviewPermission allowed={previewAllowed} set={setPreviewAllowed} />
      ) : (
        <p>Decision export · {previewAllowed ? 'Receipt and approved preview' : 'Receipt only'}</p>
      )}
      {!link ? (
        <button className={primary} disabled={!draft} onClick={onCreateLink}>
          Create private link
        </button>
      ) : (
        <label>
          Private link
          <input
            className="sp-input"
            readOnly
            onFocus={(e) => e.target.select()}
            value={location.origin + '/#review/' + link.token}
          />
        </label>
      )}
      {activity}
    </>
  )
}
