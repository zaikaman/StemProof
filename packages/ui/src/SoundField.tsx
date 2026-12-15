import { memo, type ReactNode } from 'react'
import { Mark } from './site'
import './sound-field.css'

type Scene = 'mix' | 'studio' | 'keys' | 'review' | 'projects' | 'team' | 'requests'

// These illustrations are independent of the audio in a review.
function contour(scene: Scene, t: number) {
  const y = 180 + 64 * t
  if (scene === 'review') {
    const bend = 142 * Math.sin(Math.PI * t)
    return `M-10 ${y} C125 ${40 - bend} 270 ${245 + bend} 390 ${180 + 46 * t}
      S675 ${185 + 62 * t} 755 ${175 - 40 * t}
      S973 ${300 - bend} 1110 ${360 - y}`
  }
  if (scene === 'mix' || scene === 'requests') {
    const arc = 180 + 136 * Math.cos(t * Math.PI)
    return `M-10 ${y} C145 ${arc} 210 ${110 + 154 * t} 342 ${161 - 40 * t}
      S475 180 550 180 S630 ${258 - 145 * t} 760 ${185 - 58 * t}
      S989 ${360 - arc} 1110 ${360 - y}`
  }
  if (scene === 'studio' || scene === 'team') {
    const h = t * t * 120 + 36 * t
    return `M-10 ${y} C185 ${340 - h} 215 ${-48 + h} 420 ${170 + h / 2}
      S640 ${-75 + h} 795 ${108 + h}
      S985 ${222 + t * 75} 1110 ${y}`
  }
  const a = Math.sin(t * Math.PI)
  const b = Math.cos(t * Math.PI)
  return `M-10 ${y} C180 ${180 + 230 * a} 290 ${180 - 325 * b} 550 180
    S920 ${180 - 230 * a} 1110 ${360 - y}`
}

const Lines = memo(function Lines({ scene }: { scene: Scene }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 1100 360" preserveAspectRatio="none" className="sound-lines">
      {Array.from({ length: 54 }, (_, i) => (
        <path key={i} d={contour(scene, i / 27 - 1)} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
})

// The artwork is unlabelled so it can't be mistaken for an actual project or verdict.
function Pressing({ scene }: { scene: 'review' | 'team' | 'projects' }) {
  return (
    <div className="record-sleeve" aria-hidden="true">
      {scene !== 'projects' && (
        <div className="sleeve-vinyl">
          <Mark />
        </div>
      )}
      {scene === 'team' ? (
        <div className="sleeve-vinyl">
          <Mark />
        </div>
      ) : (
        <div className="sleeve-cover">
          <svg viewBox="0 0 160 160" fill="none" stroke="currentColor">
            <path d="M8 13V8h5m134 0h5v5M8 147v5h5m134 0h5v-5" />
            {Array.from({ length: 44 }, (_, i) => (
              <ellipse
                key={i}
                cx="80"
                cy="80"
                rx="73"
                ry="35"
                transform={`rotate(${(i * 180) / 44} 80 80)`}
                strokeWidth=".75"
              />
            ))}
            <circle cx="80" cy="80" r="31" strokeDasharray="1 2" />
            <circle cx="80" cy="80" r="28" fill="currentColor" />
          </svg>
          <Mark />
        </div>
      )}
    </div>
  )
}

function Cassette() {
  return (
    <svg className="request-tape" viewBox="0 0 240 152" aria-hidden="true">
      <rect x="1" y="1" width="238" height="150" rx="10" fill="#172021" stroke="#626b69" />
      <rect x="12" y="12" width="216" height="100" rx="6" fill="#deeee4" />
      <path d="M12 44h216v58H12z" fill="#1c9e92" />
      <path d="M12 50h216v44H12z" fill="#5eead4" />
      <path d="M22 27h18m-9-9v18M49 24h166M49 32h166" stroke="#172021" strokeWidth="1.5" />
      <rect x="42" y="48" width="156" height="48" rx="24" fill="#111617" stroke="#000" />
      <rect x="93" y="59" width="54" height="26" rx="3" fill="#566463" />
      <path d="M93 59h15q5 13 0 26H93zm54 0h-9q-4 13 0 26h9z" fill="#312624" />
      <path d="M117 60v5m7-5v5m7-5v5" stroke="#d2dfdb" />
      {[67, 173].map((x) => (
        <g key={x} transform={`translate(${x} 72)`} stroke="#dbe7df">
          <circle r="14" strokeWidth="5" fill="#192422" />
          <circle r="10" strokeWidth="4" strokeDasharray="4 6.47" fill="none" />
        </g>
      ))}
      <path d="M35 151l8-30h154l8 30" stroke="#656a69" fill="#293333" />
      {[58, 83, 157, 182].map((x) => (
        <circle key={x} cx={x} cy="139" r="5" fill="#090d0c" />
      ))}
      {[8, 232].map((x) => (
        <path key={x} d={`M${x} 8v1m0 134v1`} stroke="#b4bebc" strokeWidth="4" strokeLinecap="round" />
      ))}
    </svg>
  )
}

export function SoundField({ scene, children }: { scene: Scene; children?: ReactNode }) {
  return (
    <div className="sound-field" data-scene={scene}>
      <Lines scene={scene} />
      {(scene === 'review' || scene === 'projects' || scene === 'team') && <Pressing scene={scene} />}
      {scene === 'requests' && <Cassette />}
      {children}
    </div>
  )
}
