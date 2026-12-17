import { memo, useId, useMemo, type Ref } from 'react'

export const Wave = memo(function Wave({
  pcm,
  count,
  played,
  gradientRef,
}: {
  pcm: Int16Array
  count: number
  played?: number
  gradientRef?: Ref<SVGLinearGradientElement>
}) {
  const gradient = useId()
  const path = useMemo(() => {
    let points = ''
    for (let i = 0; i < count; i++) {
      let peak = 0
      const end = ((i + 1) * pcm.length) / count
      for (let n = Math.floor((i * pcm.length) / count); n < end; n++) {
        const v = pcm[n]!
        const abs = v < 0 ? -v : v
        if (abs > peak) peak = abs
      }
      const h = Math.max(0.35, Math.sqrt(peak / 32768) * 14.5)
      points += `M${i * 2 + 1} ${15 - h}v${h * 2}`
    }
    return points
  }, [count, pcm])
  return (
    <svg viewBox={`0 0 ${count * 2} 30`} preserveAspectRatio="none" aria-hidden="true">
      {played !== undefined && (
        <defs>
          <linearGradient id={gradient} ref={gradientRef}>
            <stop offset={played} stopColor="var(--played)" />
            <stop offset={played} stopColor="currentColor" />
          </linearGradient>
        </defs>
      )}
      <path stroke={played === undefined ? 'currentColor' : `url(#${gradient})`} strokeWidth="1.2" d={path} />
    </svg>
  )
})

export function formatAudioTime(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}
