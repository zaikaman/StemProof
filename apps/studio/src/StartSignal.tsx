import { memo, useId } from 'react'
import './start.css'

function Mix() {
  return Array.from({ length: 36 }, (_, i) => {
    const t = i / 35
    const peak = 247 + t * 54
    const level = 18 + t * 129
    return (
      <path key={i} d={`
        M0 89 C53 89 69 ${87 - 43*t} ${112 + 10*t} ${87 - 43*t}
        C${146 + t*34} ${87 - 43*t} 143 ${120 - 32*t} 178 ${120 - 32*t}
        C${peak - 39} ${120 - 32*t} ${peak - 50} ${level} ${peak} ${level}
        C${peak + 64} ${level} 353 ${111 - 72*t} ${395 + t*19} ${111 - 72*t}
        S458 89 540 89
      `} />
    )
  })
}

// Stagger the envelopes like takes stacked in a multitrack session.
function Takes() {
  return Array.from({ length: 32 }, (_, i) => {
    const t = i / 31
    const y = 86 + 61*t
    return (
      <path key={i} d={`
        M0 ${y} C70 ${y} 84 ${y - 18 - 29*t} ${128 + 29*t} ${y - 18 - 29*t}
        S${172 + 17*t} ${y - 5} ${196 + 30*t} ${y - 5}
        C${234 + 33*t} ${y - 5} ${223 + 53*t} ${y - 77 + 65*t} ${270 + 62*t} ${y - 77 + 65*t}
        C${329 + 61*t} ${y - 77 + 65*t} ${328 + 26*t} ${y - 3} ${368 + 21*t} ${y - 3}
        C${396 + 21*t} ${y - 3} 394 ${y - 38 + 29*t} 434 ${y - 38 + 29*t} S478 ${y} 540 ${y}
      `} />
    )
  })
}

// An expanding record groove, drawn from the spindle out.
function Grooves() {
  return (
    <g transform="translate(270 81)">
      {Array.from({ length: 54 }, (_, i) => (
        <ellipse key={i} rx={58 + 3.5*i} ry={19 + .89*i} transform={`rotate(${-18 + .51*i})`} />
      ))}
      <circle r="4" fill="var(--accent-solid)" stroke="none" />
    </g>
  )
}

const signals = { mix: Mix, projects: Takes, publish: Grooves }

export const StartSignal = memo(function StartSignal({ scene }: { scene: keyof typeof signals }) {
  const id = useId()
  const Contours = signals[scene]
  return (
    <svg className="start-signal" viewBox="0 0 540 178" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={scene === 'publish' ? -245 : 0} x2={scene === 'publish' ? 245 : 540}>
          <stop stopColor="var(--ink)" stopOpacity={scene === 'publish' ? 1 : 0} />
          <stop offset=".18" stopColor="var(--ink)" />
          <stop offset=".35" stopColor="var(--ink)" />
          <stop offset=".6" stopColor="var(--accent-solid)" />
          <stop offset=".8" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity={scene === 'publish' ? 1 : 0} />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`} strokeWidth=".95">
        <Contours />
      </g>
      <g stroke="var(--alpha-24)">
        {Array.from({ length: 61 }, (_, i) => (
          <path key={i} d={`M${30 + i*8} 174v-${i % 5 ? 3 : 7}`} />
        ))}
      </g>
      {scene === 'mix' && <>
        <path d="M270 10V174" stroke="var(--accent-solid)" />
        <path d="M265 3h10v6l-5 5-5-5Z" fill="var(--accent-solid)" />
      </>}
    </svg>
  )
})
