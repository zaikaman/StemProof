import type { ReactNode, Ref } from 'react'
import { SoundField } from './SoundField'

export function StudioHeading({
  title,
  children,
  headingRef,
  artwork,
  actions,
}: {
  title: ReactNode
  children?: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
  artwork?: 'contour' | 'team' | 'review' | 'requests' | undefined
  actions?: ReactNode
}) {
  return (
    <header className="fc-band studio-heading">
      <div>
        <h1 className="fc-page-title" tabIndex={headingRef ? -1 : undefined} ref={headingRef}>
          {title}
        </h1>
        {children}
      </div>
      {actions && <div className="studio-actions">{actions}</div>}
      {artwork === 'contour' ? (
        <svg viewBox="0 0 420 144" aria-hidden="true" fill="none" stroke="currentColor">
          {Array.from({ length: 32 }, (_, i) => (
            <path
              key={i}
              strokeDasharray="0.4 4"
              strokeLinecap="round"
              strokeWidth="1.4"
              d={`M0 ${104 - i} C110 ${80 + i * 3} 124 ${-60 + i * 5} 214 ${68 + i * 2}
              S340 ${148 - i * 8} 434 ${40 + 3 * i}`}
            />
          ))}
        </svg>
      ) : (
        artwork && <SoundField scene={artwork} />
      )}
    </header>
  )
}
