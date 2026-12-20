import {mixerKey} from '@stemproof/ui'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { IconPause, IconPlay, LoadingNote } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { peakOf, formatDb } from '../audio/levels'
import { duration, RATE } from './units'
import { FrameInput } from './Track'
import type { Render, TimelineStore } from './store'

export function Transport({
  suspended,
  store,
  render,
  locked,
  root,
  zoom,
  spindle,
}: {
  suspended: boolean
  store: TimelineStore
  render: Render | undefined
  locked: boolean
  zoom: number
  spindle: RefObject<HTMLDivElement | null>
  root: RefObject<HTMLElement | null>
}) {
  const masterFrames = useStore(store, (s) => s.recipe.masterFrames)
  const current = useRef(render)
  const meter = useRef<HTMLDivElement>(null)
  const reading = useRef<HTMLSpanElement>(null)
  const edit = useStore(store, (s) => s.edit)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const playingRef = useRef(false)
  const frameRef = useRef(0)
  const masterFramesRef = useRef(masterFrames)
  masterFramesRef.current = masterFrames
  const timeRef = useRef<HTMLSpanElement | null>(null)
  const [pan, setPan] = useState(0)
  const windowFrames = Math.ceil(masterFrames / zoom)
  const lastStart = masterFrames - windowFrames
  const startFrame = Math.min(pan, lastStart)
  const visible = useRef({ startFrame, windowFrames })
  visible.current = { startFrame, windowFrames }
  const seekRef = useRef<HTMLInputElement | null>(null)

  function syncFrame(value: number, running = false) {
    const mix = current.current
    if (mix && meter.current && reading.current) {
      // Measure the last 100 ms of both channels, before monitor gain.
      const end = Math.min(mix.pcm.length / 4, Math.floor(value))
      const start = Math.max(0, end - RATE / 10)
      const peak = running
        ? peakOf(new Int16Array(mix.pcm.buffer, mix.pcm.byteOffset + start * 4, (end - start) * 2))
        : mix.peakDb
      reading.current.textContent = formatDb(peak) + ' dBFS'
      meter.current.style.setProperty('--level', String(Math.max(0, 1 + peak / 60)))
      meter.current.classList.toggle('mix-clip', peak >= -0.3)
    }
    frameRef.current = value
    const total = masterFramesRef.current
    const clamped = Math.min(value, total)
    root.current?.style.setProperty('--playhead', 100 * clamped / total + '%')
    if (spindle.current) {
      // 33 1/3 RPM, one revolution per 1.8 seconds.
      spindle.current.style.setProperty('--spin', clamped / (RATE * 1.8) + 'turn')
      spindle.current.style.setProperty('--sweep', 16 * clamped / total + 'deg')
    }
    if (timeRef.current) timeRef.current.textContent = duration(clamped)
    const { startFrame: left, windowFrames: span } = visible.current
    if (running && (clamped < left || clamped >= left + span) && span < total) {
      setPan(Math.min(total - span, clamped))
    }
    if (seekRef.current) {
      seekRef.current.value = String(clamped)
      seekRef.current.setAttribute('aria-valuetext', duration(seekRef.current.valueAsNumber))
    }
  }

  const player = useMemo(
    () =>
      transport(
        (value, running) => {
          syncFrame(value, running)
          if (running !== playingRef.current) {
            playingRef.current = running
            setPlaying(running)
          }
        },
        () => setError(true),
      ),
    [],
  )
  useLayoutEffect(() => {
    current.current = render
    player.replace(render?.pcm)
  }, [player, render])
  useLayoutEffect(() => {
    const frame = frameRef.current
    setPan(Math.max(0, Math.min(lastStart, frame - Math.floor(windowFrames / 2))))
    syncFrame(frame)
  }, [masterFrames, zoom])
  useLayoutEffect(() => {
    root.current?.style.setProperty('--pan', 100 * startFrame / masterFrames + '%')
    if (seekRef.current) {
      seekRef.current.value = String(frameRef.current)
      seekRef.current.setAttribute('aria-valuetext', duration(seekRef.current.valueAsNumber))
    }
  }, [startFrame, masterFrames, zoom])
  useEffect(() => () => player.close(), [player])
  useLayoutEffect(() => {
    if (suspended) player.pause()
  }, [player, suspended])
  function toggle() {
    setError(false)
    if (playing) player.pause()
    else void player.play()
  }
  return (
    <>
      <div
        className="mix-deck"
        tabIndex={0}
        role="group"
        aria-label="Playback. Space to play or pause"
        onKeyDown={(e) => {
          if(e.target!==e.currentTarget||!render||suspended)return
          const action=mixerKey(e.nativeEvent)
          if(action==='Seek back'||action==='Seek forward'){
            e.preventDefault()
            player.seek(Math.max(0,Math.min(masterFrames,frameRef.current+(action==='Seek back'?-RATE:RATE))))
          }
          if (action==='Play or pause') {
            e.preventDefault()
            if (!e.repeat) toggle()
          }
        }}
      >
        <div className="mix-line">
          <button type="button" disabled={!render} className="fc-btn fc-btn-primary mix-play" onClick={toggle}>
            {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
            {playing ? 'Pause mix' : 'Play mix'}
          </button>
          <button
            type="button"
            disabled={!render}
            className="fc-btn fc-btn-secondary mix-restart"
            aria-label="Restart"
            title="Restart"
            onClick={() => { setPan(0); player.seek(0) }}
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M3 2h1.6v12H3zm10 0v12L5 8z" />
            </svg>
          </button>
          <button type="button" aria-label="Loop mix" title="Loop mix" aria-pressed={loop}
            className="fc-btn fc-btn-secondary mix-loop"
            onClick={() => { player.loop(!loop); setLoop(!loop) }}>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
              strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 10V8a4 4 0 0 1 4-4h10l-3-3m3 3-3 3m5 3v2a4 4 0 0 1-4 4H4l3 3m-3-3 3-3" />
            </svg>
          </button>
          <span className="mix-time sp-mono">
            <b ref={timeRef}>{duration(frameRef.current)}</b><span> / {duration(masterFrames)}</span>
          </span>
          {render ? (
            <div className="mix-master" ref={meter} role="group" aria-label="Master peak">
              <span>Master</span>
              <span className="mix-level" aria-hidden="true" />
              <span className="sp-mono" ref={reading} />
              {render.peakDb >= -0.3 && (
                <span className="mix-clip">{render.clipped ? 'Clipping detected' : 'Clipping risk'}. Lower the volume.</span>
              )}
            </div>
          ) : <LoadingNote as="span" compact label="Rendering…" />}
          <FrameInput
            seconds
            name="Mix length (seconds)"
            label="Mix length (s)"
            value={masterFrames}
            change={(n) => edit(0, n)}
            disabled={locked}
          />
        </div>
        {error && <p role="alert">Playback stopped. Check your audio device and press Play mix.</p>}
      </div>
      <div className="mix-ruler">
        <span>Recordings</span>
        <div className="mix-scale">
          <input
            ref={seekRef}
            type="range"
            aria-label="Seek mix"
            aria-valuetext={duration(Math.min(frameRef.current, masterFrames))}
            min={startFrame}
            max={startFrame + windowFrames}
            defaultValue={Math.min(frameRef.current, masterFrames)}
            disabled={!render}
            onChange={(e) => player.seek(e.target.valueAsNumber)}
            onKeyDown={e => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
              e.preventDefault()
              const step = e.shiftKey ? RATE : RATE / 10
              const target = e.currentTarget.valueAsNumber + (e.key === 'ArrowLeft' ? -step : step)
              const next = Math.max(0, Math.min(masterFrames, target))
              if (next < startFrame || next > startFrame + windowFrames) {
                setPan(Math.min(lastStart, Math.max(0, next - Math.floor(windowFrames / 2))))
              }
              player.seek(next)
            }}
          />
          <div className="mix-ticks" aria-hidden="true">
            {[0, 1, 2, 3, 4].map(n => (
              <span key={n} style={{ left: n * 25 + '%' }}>
                {Number(((startFrame + windowFrames * n / 4) / RATE).toFixed(3))} s
              </span>
            ))}
          </div>
        </div>
        <span>Channel controls</span>
        {lastStart > 0 && (
          <label className="mix-pan">
            Pan
            <input type="range" aria-label="Pan timeline" min={0} max={lastStart} value={startFrame}
              aria-valuetext={duration(startFrame)} onChange={e => setPan(e.target.valueAsNumber)} />
          </label>
        )}
      </div>
    </>
  )
}
