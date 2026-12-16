import type { ReactNode } from 'react'

export type BadgeTone = 'pass' | 'fail' | 'unknown' | 'warn' | 'info' | 'neutral'

function ToneIcon({ tone }: { tone: BadgeTone }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {tone === 'pass' ? (
        <polyline points="3.5 8.5 6.5 11.5 12.5 5" />
      ) : tone === 'fail' ? (
        <>
          <path d="m4.5 4.5 7 7" />
          <path d="m11.5 4.5-7 7" />
        </>
      ) : tone === 'unknown' ? (
        <>
          <path d="M6 6.2a2.2 2.2 0 0 1 4.2.7c0 1.4-2.2 1.8-2.2 3.1" />
          <circle cx="8" cy="12.5" r="0.6" fill="currentColor" stroke="none" />
        </>
      ) : tone === 'warn' ? (
        <>
          <path d="M8 4.2v4.8" />
          <circle cx="8" cy="11.8" r="0.6" fill="currentColor" stroke="none" />
        </>
      ) : (
        <circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" />
      )}
    </svg>
  )
}

export function StatusBadge({
  tone,
  children,
  className = '',
}: {
  tone: BadgeTone
  children: ReactNode
  className?: string
}) {
  return (
    <span className={`sp-badge sp-badge-${tone} ${className}`.trim()}>
      <ToneIcon tone={tone} />
      <span>{children}</span>
    </span>
  )
}
