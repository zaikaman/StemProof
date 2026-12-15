import type { ReactNode } from 'react'

export type BadgeTone = 'pass' | 'fail' | 'unknown' | 'warn' | 'info' | 'neutral'

const icons: Record<BadgeTone, string> = {
  pass: '✓',
  fail: '×',
  unknown: '?',
  warn: '!',
  info: '·',
  neutral: '·',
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
      <span aria-hidden="true">{icons[tone]}</span>
      <span>{children}</span>
    </span>
  )
}
