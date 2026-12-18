import { memo } from 'react'

// A repeatable sleeve design for a public identifier. Decorative only.
export const SleevePrint = memo(function SleevePrint({ id }: { id: string }) {
  let seed = 0
  for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  const angle = (seed % 120) - 60
  const twist = ((seed >>> 8) % 10) + 3
  const offset = ((seed >>> 16) % 22) - 11
  return (
    <svg className="sleeve-print" viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" fill="var(--sleeve-paper)" />
      <circle cx={50 + offset} cy={50 - offset} r="29" fill="var(--accent-bright)" />
      <g transform={`rotate(${angle} 50 50)`} stroke="var(--sleeve-ink)" strokeWidth=".85" fill="none">
        {Array.from({ length: 24 }, (_, i) => (
          <ellipse key={i} cx="50" cy={27 + 2 * i} rx="45" ry="17"
            transform={`rotate(${(i - 12) * twist} 50 50)`} />
        ))}
      </g>
      <path d="M6 7h12M6 10h6M82 93h12" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  )
})

export function Instrument({ index }: { index: number }) {
  return (
    <svg className="instrument" viewBox="0 0 32 32" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {index === 0 ? (
        <>
          <ellipse cx="16" cy="14" rx="12" ry="4" />
          <path d="M4 14v9c0 5 24 5 24 0v-9M5 16l5 9 6-7 6 7 5-9M6 4l10 9M26 4l-8 8" />
        </>
      ) : index === 1 ? (
        <path d="M18 13 27 4l2 2-9 10c4 5-4 4-4 7 0 6-6 7-10 3s-3-9 2-10c4-1 2-7 7-7 2 0 0 5 3 4ZM9 20l4 4M11 22 23 10M23 5l2 2M26 8l2 2" />
      ) : (
        <>
          <rect x="3" y="6" width="26" height="20" rx="2" />
          <path d="M9.5 6v20M16 6v20M22.5 6v20M9.5 7v10M16 7v10M22.5 7v10" />
          <path d="M9.5 7v10M16 7v10M22.5 7v10" strokeWidth="3.6" />
        </>
      )}
    </svg>
  )
}
