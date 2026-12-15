import { useId, useMemo } from 'react'

export function Wave({ pcm, count, played }: { pcm: Int16Array; count: number; played?: number }) {
  const gradient = useId()
  const path = useMemo(() => {
    let points = ''
    for (let i = 0; i < count; i++) {
      let peak = 0
      for (let n = Math.floor((i * pcm.length) / count); n < ((i + 1) * pcm.length) / count; n++) {
        peak = Math.max(peak, Math.abs(pcm[n]!))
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
          <linearGradient id={gradient}>
            <stop offset={played} stopColor="var(--played)" />
            <stop offset={played} stopColor="currentColor" />
          </linearGradient>
        </defs>
      )}
      <path stroke={played === undefined ? 'currentColor' : `url(#${gradient})`} strokeWidth="1.2" d={path} />
    </svg>
  )
}

export function formatAudioTime(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}
