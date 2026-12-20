import { useState } from 'react'
import type { Placement } from '../audio/arrange'

const time = (frames: number) => Number((frames / 48000).toFixed(4))
export function FadeShape({ clip }: { clip: Placement }) {
  const span = Math.max(1, clip.to - clip.from - 1)
  const rise = (100 * (clip.fadeIn ?? 0)) / span
  const fall = (100 * (clip.fadeOut ?? 0)) / span
  return (
    <svg className="ar-envelope" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={`M0 0V100L${rise} 0Z M100 0V100L${100 - fall} 0Z`} fill="var(--surface)" opacity=".78" />
      <path
        d={`M0 ${rise ? 98 : 2} L${rise} 2 H${100 - fall} L100 ${fall ? 98 : 2}`}
        stroke="currentColor"
        fill="none"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function Fades({
  clip,
  allowed,
  change,
}: {
  clip: Placement
  allowed: boolean
  change: (patch: Partial<Placement>) => void
}) {
  const [typing, write] = useState<{ key: string; text: string }>()
  const room = Math.max(0, clip.to - clip.from - 1)
  const rise = clip.fadeIn ?? 0
  const fall = clip.fadeOut ?? 0
  return (
    <details className="ar-fades">
      <summary>
        <span>Fades</span>
        <span className="ar-disclosure-meta">{rise || fall ? time(rise) + ' s in · ' + time(fall) + ' s out' : 'Off'}</span>
      </summary>
      <div className="ar-fade-grid">
        {(['fadeIn', 'fadeOut'] as const).map((key) => {
          const incoming = key === 'fadeIn'
          const max = room - (incoming ? fall : rise)
          const n = clip[key] ?? 0
          const title = incoming ? 'Fade in' : 'Fade out'
          const set = (value: number) => change({ [key]: Math.max(0, Math.min(max, Math.round(value))) })
          return (
            <div key={key}>
              <label>
                {title}
                <span>
                  <input
                    className="sp-input sp-mono"
                    aria-label={title + ' seconds'}
                    type="number"
                    min="0"
                    max={max / 48000}
                    step="any"
                    value={typing?.key === key ? typing.text : Number((n / 48000).toFixed(6))}
                    onBlur={() => write(undefined)}
                    onChange={(e) => {
                      write({ key, text: e.target.value })
                      if (e.target.value !== '') set(Number(e.target.value) * 48000)
                    }}
                  />{' '}
                  s
                </span>
              </label>
              <input
                type="range"
                min="0"
                max={Math.max(0, max)}
                value={n}
                aria-label={title + ' length'}
                aria-valuetext={time(n) + ' seconds'}
                onChange={(e) => set(+e.target.value)}
              />
            </div>
          )
        })}
        <div className="ar-fade-preview" aria-hidden="true">
          <FadeShape clip={clip} />
        </div>
      </div>
      <div className="ar-fade-foot">
        <span>
          {allowed
            ? 'Linear gain · Applied to this clip only'
            : 'Private draft only · This recording restricts gain edits'}
        </span>
        <button
          className="fc-btn fc-btn-sm fc-btn-ghost"
          disabled={!rise && !fall}
          onClick={() => change({ fadeIn: 0, fadeOut: 0 })}
        >
          Reset fades
        </button>
      </div>
    </details>
  )
}
