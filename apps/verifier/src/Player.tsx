import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Instrument } from '@stemproof/ui'
import { stems } from './Payments'
import type { Result } from './worker'

function Wave({ pcm, count, played }: { pcm: Int16Array; count: number; played?: number }) {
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

function time(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}

export function usePlayer(result: Result | undefined) {
  const [solo, setSolo] = useState(-1)
  const [position, move] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, repeat] = useState(false)
  const [error, setError] = useState('')
  const source = useRef<AudioBufferSourceNode | null>(null)
  const context = useRef<AudioContext | null>(null)
  const animation = useRef(0)
  const audio = result?.audio
  const pcm = audio?.stems[solo] ?? audio?.master
  const duration = pcm ? pcm.length / (solo < 0 ? 96000 : 48000) : 0

  function stop() {
    cancelAnimationFrame(animation.current)
    source.current?.stop()
    source.current?.disconnect()
    source.current = null
    setPlaying(false)
  }

  useEffect(
    () => () => {
      cancelAnimationFrame(animation.current)
      source.current?.stop()
      void context.current?.close()
    },
    [],
  )

  function start(index: number, offset: number) {
    stop()
    if (!audio) return
    setError('')
    try {
      const ctx = (context.current ??= new AudioContext())
      void ctx.resume().catch(() => {
        stop()
        setError('Playback unavailable')
      })
      const samples = audio.stems[index] ?? audio.master
      const channels = index < 0 ? 2 : 1
      const buffer = ctx.createBuffer(channels, samples.length / channels, 48000)
      for (let c = 0; c < channels; c++) {
        const data = buffer.getChannelData(c)
        for (let i = 0; i < data.length; i++) data[i] = samples[i * channels + c]! / 32768
      }
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.loop = loop
      node.connect(ctx.destination)
      const from = offset < buffer.duration ? offset : 0
      const then = ctx.currentTime
      node.start(then, from)
      source.current = node
      setPlaying(true)
      node.onended = () => {
        if (source.current === node) {
          stop()
          move(0)
        }
      }
      const tick = () => {
        if (source.current !== node) return
        move((ctx.currentTime - then + from) % buffer.duration)
        animation.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      stop()
      setError('Playback unavailable')
    }
  }

  function choose(index: number) {
    const next = solo === index ? -1 : index
    setSolo(next)
    start(next, position)
  }

  const tracks = audio?.stems.length ? (
    <div className="tracks" role="group" aria-label="Included stem recordings">
      {audio.stems.map((stem, i) => {
        const isSolo = i === solo
        return (
          <button
            key={i}
            type="button"
            className="track"
            aria-label={isSolo ? undefined : 'Solo ' + stems[i]}
            aria-pressed={isSolo}
            onClick={() => choose(i)}
          >
            <strong className="track-name"><Instrument index={i} />{stems[i]}</strong>
            <div className="track-wave">
              <Wave pcm={stem} count={96} />
            </div>
            <span className="track-action">{isSolo ? 'Unsolo' : 'Solo'}</span>
          </button>
        )
      })}
    </div>
  ) : null

  const controls = pcm ? (
    <div className="transport">
      <button
        type="button"
        className={'play' + (playing ? ' playing' : '')}
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => (playing ? stop() : start(solo, position))}
      />
      <div className="now">
        <span className="now-label">{error || (stems[solo] ? stems[solo] + ' solo' : 'Full mix')}</span>
        <time className="numeric">{time(position)}</time>
      </div>
      <div className="timeline">
        <Wave pcm={pcm} count={240} played={duration ? position / duration : 0} />
        <i style={{ left: (duration ? (position / duration) * 100 : 0) + '%' }} />
        <input
          aria-label="Playback position"
          type="range"
          min={0}
          max={duration}
          step={0.01}
          value={position}
          onChange={(e) => {
            const t = +e.target.value
            move(t)
            if (playing) start(solo, t)
          }}
        />
      </div>
      <time className="numeric duration">{time(duration)}</time>
      <button
        type="button"
        className="loop"
        aria-label="Loop"
        aria-pressed={loop}
        onClick={() => {
          repeat(!loop)
          if (source.current) source.current.loop = !loop
        }}
      >
        <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M4 17v-3q0-6 6-6h15m-5-5 5 5-5 5M28 15v3q0 6-6 6H7m5-5-5 5 5 5" />
        </svg>
      </button>
    </div>
  ) : null

  return { solo, choose, tracks, controls }
}
