import { memo, useId } from 'react'

// Two banks of fine curves share a baseline and cross like the channels of a stereo signal.
export const Signal = memo(function Signal() {
  const id = useId()
  return (
    <svg className="sv-signal" viewBox="0 0 440 142" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="var(--ink)" stopOpacity="0" />
          <stop offset=".2" stopColor="var(--ink)" />
          <stop offset=".48" stopColor="var(--accent-solid)" />
          <stop offset=".7" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke={'url(#' + id + ')'} strokeWidth=".92">
        {Array.from({ length: 36 }, (_, i) => {
          const t = i / 35
          return (
            <path key={i} d={
              'M0 72 C61 72 64 ' + (76 - 42*t) + ' 105 ' + (74 - 28*t) +
              ' S160 ' + (127 - 40*t) + ' 193 ' + (73 + 36*t) +
              ' C236 ' + (1 + 121*t) + ' 250 ' + (4 + 112*t) + ' 282 ' + (61 + 12*t) +
              ' S340 ' + (76 - 54*t) + ' 374 ' + (72 - 9*t) + ' Q398 75 440 72'
            } />
          )
        })}
      </g>
      <g stroke="var(--alpha-24)">
        {Array.from({length: 43}, (_, i) => <path key={i} d={'M' + (10 + i*10) + ' 132v' + (i%7 ? 2 : 6)} />)}
      </g>
    </svg>
  )
})
