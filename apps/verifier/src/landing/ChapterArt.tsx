import { memo } from 'react'
import { chapters } from './chapters'

// Keep each drawing in the same coordinate space as its foreground object.
function Grooves() {
  return (
    <>
      <circle r="292" strokeDasharray="1 6.06" strokeWidth="12" />
      <circle r="282" />
      <circle r="265" strokeDasharray="3 6" />
      <circle r="250" />
      <path d="M-330 0H330M0-330V330" strokeDasharray="2 5" />
    </>
  )
}

function FrameMarks() {
  return (
    <path d="M-288-214h32m-16-16v32m528-16h32m-16-16v32M-288 214h32m-16-16v32m528-16h32m-16-16v32" />
  )
}

export const ChapterArt = memo(function ChapterArt({ chapter }: { chapter: number }) {
  const name = chapters[chapter]
  const left = name === 'Payment' || name === 'Delivery' || name === 'Report'
  let drawing
  switch (name) {
    case 'Stems':
      drawing = <Grooves />
      break
    case 'Payment':
      drawing = (
        <>
          <FrameMarks />
          <path d="M-180-130v-96h360v96M0-226v96M-180 130v96h360v-96M0 226v-96" />
          {[-180, 0, 180].map(x => (
            <g key={x} fill="currentColor">
              <circle cx={x} cy="-226" r="4" />
              <circle cx={x} cy="226" r="4" />
            </g>
          ))}
        </>
      )
      break
    case 'Recut':
      drawing = (
        <>
          {[-240, 240].map(y => (
            <g key={y} transform={`translate(0 ${y})`}>
              <path d="M-300 0H300" />
              <path d="M-300 0H300" strokeWidth="14" strokeDasharray="1 9" />
              <path d="M-300 0H300" strokeWidth="30" strokeDasharray="2 48" />
            </g>
          ))}
          <path d="M-60-240V240" strokeDasharray="4 5" />
          <path d="M-68-268h16l-8 12zM-68 268h16l-8-12z" fill="currentColor" />
        </>
      )
      break
    case 'Delivery':
      drawing = (
        <g transform="rotate(-8)">
          {[220, 233, 246, 259].map(r => (
            <rect key={r} x={-r} y={-r} width={2 * r} height={2 * r} rx="12" />
          ))}
        </g>
      )
      break
    case 'Campaigns':
      drawing = (
        <>
          <g transform="translate(-100 -38) scale(.72)">
            <Grooves />
          </g>
          <g transform="translate(100 38) scale(.72)">
            <Grooves />
          </g>
        </>
      )
      break
    case 'Report':
      drawing = (
        <>
          <FrameMarks />
          <path d="M-246-270V270M246-270V270" strokeWidth="12" strokeDasharray="2 6" />
          <path d="M-220-270V270M220-270V270M-265-247H265M-265 247H265" strokeDasharray="5 5" />
        </>
      )
      break
    default:
      return null
  }
  return (
    <svg className={left ? 'art-left' : 'art-right'} viewBox="-300 -300 600 600" fill="none" stroke="currentColor">
      {drawing}
    </svg>
  )
})
