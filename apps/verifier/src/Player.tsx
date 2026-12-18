import { useEffect, useMemo, useRef, useState } from 'react'
import { Instrument, Wave, formatAudioTime } from '@stemproof/ui'
import { stems } from './Payments'
import type { Result } from './worker'

const bufferCache = new WeakMap<AudioContext, WeakMap<Int16Array, AudioBuffer>>()
const SAMPLE_SCALE = 1 / 32768

function getDecodedBuffer(ctx: AudioContext, samples: Int16Array, channels: number): AudioBuffer {
  let byPcm = bufferCache.get(ctx)
  if (!byPcm) {
    byPcm = new WeakMap()
    bufferCache.set(ctx, byPcm)
  }
  let buffer = byPcm.get(samples)
  if (!buffer) {
    buffer = ctx.createBuffer(channels, samples.length / channels, 48000)
    for (let c = 0; c < channels; c++) {
      const data = buffer.getChannelData(c)
      if (channels === 1) {
        for (let i = 0; i < data.length; i++) data[i] = samples[i]! * SAMPLE_SCALE
      } else {
        for (let i = 0; i < data.length; i++) data[i] = samples[i * channels + c]! * SAMPLE_SCALE
      }
    }
    byPcm.set(samples, buffer)
  }
  return buffer
}

export function usePlayer(result: Result | undefined, mixLabel = 'Full mix') {
  const [solo, setSolo] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [loop, repeat] = useState(false)
  const [error, setError] = useState('')
  const positionRef = useRef(0)
  const source = useRef<AudioBufferSourceNode | null>(null)
  const context = useRef<AudioContext | null>(null)
  const animation = useRef(0)
  const timeRef = useRef<HTMLTimeElement | null>(null)
  const playheadRef = useRef<HTMLElement | null>(null)
  const rangeRef = useRef<HTMLInputElement | null>(null)
  const gradientRef = useRef<SVGLinearGradientElement | null>(null)
  const audio = result?.audio
  const playingAudio = useRef<typeof audio>(undefined)
  const pcm = audio?.stems[solo] ?? audio?.master
  const duration = pcm ? pcm.length / (solo < 0 ? 96000 : 48000) : 0
  const lastSecond = useRef(-1)

  function syncPlayhead(t: number, total: number) {
    positionRef.current = t
    const whole = Math.floor(t)
    if (timeRef.current && whole !== lastSecond.current) {
      lastSecond.current = whole
      timeRef.current.textContent = formatAudioTime(t)
    }
    if (rangeRef.current) rangeRef.current.value = String(t)
    const frac = total ? t / total : 0
    if (playheadRef.current) playheadRef.current.style.left = frac * 100 + '%'
    const stops = gradientRef.current?.children
    if (stops && stops.length >= 2) {
      const offset = String(frac)
      stops[0]!.setAttribute('offset', offset)
      stops[1]!.setAttribute('offset', offset)
    }
  }

  function stop() {
    cancelAnimationFrame(animation.current)
    source.current?.stop()
    source.current?.disconnect()
    source.current = null
    playingAudio.current = undefined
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

  // A new review or selected master must never play the previous buffer.
  useEffect(() => {
    // A record click can already have started the new master in the user gesture.
    if (audio && audio === playingAudio.current) return
    stop()
    lastSecond.current = -1
    syncPlayhead(0, 0)
    setSolo(-1)
    setError('')
  }, [audio])

  function start(index: number, offset: number, track = audio) {
    stop()
    if (!track) return
    setError('')
    try {
      const ctx = (context.current ??= new AudioContext())
      void ctx.resume().catch(() => {
        stop()
        setError('Playback unavailable')
      })
      const samples = track.stems[index] ?? track.master
      const channels = index < 0 ? 2 : 1
      const buffer = getDecodedBuffer(ctx, samples, channels)
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.loop = loop
      node.connect(ctx.destination)
      const from = offset < buffer.duration ? offset : 0
      const then = ctx.currentTime
      node.start(then, from)
      source.current = node
      playingAudio.current = track
      setPlaying(true)
      node.onended = () => {
        if (source.current === node) {
          stop()
          lastSecond.current = -1
          syncPlayhead(0, buffer.duration)
        }
      }
      const tick = () => {
        if (source.current !== node) return
        const pos = (ctx.currentTime - then + from) % buffer.duration
        syncPlayhead(pos, buffer.duration)
        animation.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      stop()
      setError('Playback unavailable')
    }
  }

  function toggleMaster(master: Result) {
    if (playing && audio === master.audio) return stop()
    setSolo(-1)
    // Switching records mid-play keeps the same beat for direct A/B listening.
    const resume = playing || audio === master.audio
    start(-1, resume ? positionRef.current : 0, master.audio)
  }

  function choose(index: number) {
    const next = solo === index ? -1 : index
    setSolo(next)
    start(next, positionRef.current)
  }

  const tracks = useMemo(
    () =>
      audio?.stems.length ? (
        <div className="tracks" role="group" aria-label="Included stem recordings">
          {audio.stems.map((stem, i) => {
            const isSolo = i === solo
            return (
              <button
                key={i}
                type="button"
                className="track"
                data-slot={i}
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
      ) : null,
    [audio, solo],
  )

  const controls = pcm ? (
    <div className="transport">
      <button
        type="button"
        className={'play' + (playing ? ' playing' : '')}
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => (playing ? stop() : start(solo, positionRef.current))}
      />
      <div className="now">
        <span className="now-label">{error || (stems[solo] ? stems[solo] + ' solo' : mixLabel)}</span>
        <time ref={timeRef} className="numeric">{formatAudioTime(positionRef.current)}</time>
      </div>
      <div className="timeline">
        <Wave
          pcm={pcm}
          count={240}
          played={duration ? positionRef.current / duration : 0}
          gradientRef={gradientRef}
        />
        <i ref={playheadRef} style={{ left: (duration ? (positionRef.current / duration) * 100 : 0) + '%' }} />
        <input
          ref={rangeRef}
          aria-label="Playback position"
          type="range"
          min={0}
          max={duration}
          step={0.01}
          defaultValue={positionRef.current}
          onChange={(e) => {
            const t = +e.target.value
            lastSecond.current = -1
            syncPlayhead(t, duration)
            if (playing) start(solo, t)
          }}
        />
      </div>
      <time className="numeric duration">{formatAudioTime(duration)}</time>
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

  return { solo, choose, tracks, controls, playing, toggleMaster }
}
