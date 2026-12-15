import { memo, type ReactNode } from 'react'
import './sound-field.css'

type Scene = 'mix' | 'studio' | 'keys'

// These illustrations are independent of the audio in a review.
function contour(scene: Scene, t: number) {
  const y = 180 + 64 * t
  if (scene === 'mix') {
    const arc = 180 + 136 * Math.cos(t * Math.PI)
    return `M-10 ${y} C145 ${arc} 210 ${110 + 154 * t} 342 ${161 - 40 * t}
      S475 180 550 180 S630 ${258 - 145 * t} 760 ${185 - 58 * t}
      S989 ${360 - arc} 1110 ${360 - y}`
  }
  if (scene === 'studio') {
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

export function SoundField({ scene, children }: { scene: Scene; children?: ReactNode }) {
  return (
    <div className="sound-field" data-scene={scene}>
      <Lines scene={scene} />
      {children}
    </div>
  )
}
