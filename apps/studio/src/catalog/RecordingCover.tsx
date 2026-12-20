import { memo, useId } from 'react'
import './covers.css'

// Different listings can use identical audio. Include the title to distinguish those covers.
type CoverStem = { title: string; grant: { source: string; slot?: number } }

export const RecordingCover = memo(function RecordingCover({ stem, pack }: { stem: CoverStem; pack?: string | undefined }) {
  const { source } = stem.grant
  const pattern = useId()
  let seed = 0
  for (const c of source + stem.title.trim()) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  // Keep the same print family and palette across a pack, with distinct geometry per part.
  let family = seed
  if (pack) {
    family = 0
    for (const c of pack) family = (Math.imul(family, 31) + c.charCodeAt(0)) >>> 0
  }
  const slot = stem.grant.slot ?? family % 3
  const offset = (seed % 34) - 17
  const tilt = (seed >>> 8) % 38
  const mirror = (seed >>> 15) % 2
  return (
    <svg className="sleeve-print recording-cover" style={pack ? {filter: 'hue-rotate(' + (family % 360) + 'deg)'} : undefined} data-slot={slot} viewBox="0 0 240 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <pattern id={pattern} patternUnits="userSpaceOnUse" width="3" height="3">
          <circle cx="1" cy="1" r=".64" fill="var(--keyline)" />
        </pattern>
      </defs>
      <rect width="240" height="240" fill="var(--stock)" />
      <g transform={mirror ? 'translate(240 0) scale(-1 1)' : undefined}>
        {slot === 0 ? <>
          <circle cx={58 + offset} cy="62" r="88" fill="var(--pigment)" />
          <circle cx="178" cy="186" r="104" fill={`url(#${pattern})`} />
          <g transform={`rotate(${tilt - 48} 120 120)`}>
            {Array.from({ length: 23 }, (_, i) =>
              <ellipse key={i} cx={44 + i * 7} cy={120 + Math.sin(i / 6) * offset} rx={38 + i * 1.5}
                ry={86 - i * 1.7} stroke="var(--keyline)" strokeWidth={1.5 + i / 8} fill="none" />
            )}
          </g>
          <circle cx="76" cy={163 + offset} r="21" fill="var(--highlight)" />
        </> : slot === 1 ? <>
          <circle cx={136 - offset * 3} cy={76 + offset} r={54 + tilt / 2} fill="var(--highlight)" />
          <circle cx={60 + offset} cy="118" r="78" fill={`url(#${pattern})`} />
          {Array.from({ length: 40 }, (_, i) => {
            const y = 66 + i * 4
            const crest = 114 + offset * 4 + i * 1.2
            return <path key={i} d={`M-20 ${y + tilt} C65 ${y - 148 + i * 7} ${crest} ${y + 195 - i * 8} 260 ${y - 21}`}
              stroke={i < 16 ? 'var(--pigment)' : 'var(--keyline)'} strokeWidth={1.4 + i / 13} fill="none" />
          })}
        </> : <>
          <path d="M0 0H240V240H0Z" fill={`url(#${pattern})`} opacity=".5" />
          <circle cx={112 + offset} cy="113" r="90" fill="var(--highlight)" />
          <g transform={`rotate(${tilt / 3 - 16} 120 120)`}>
            {Array.from({ length: 13 }, (_, i) => {
              const y = 116 + 68 * Math.cos(i * .44 + offset / 13)
              return <g key={i} transform={`translate(${i * 23 - 23} ${y})`}>
                <path d="M0 0L15 -12V202H0Z" fill="var(--pigment)" />
                <path d="M15 -12L23 -7V203H15Z" fill="var(--keyline)" />
                <path d="M0 0L15 -12L23 -7L8 5Z" fill="var(--stock)" />
              </g>
            })}
          </g>
        </>}
      </g>
    </svg>
  )
})
