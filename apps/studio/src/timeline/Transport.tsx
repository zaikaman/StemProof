import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { IconPause, IconPlay, LoadingNote } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { peakOf, formatDb } from '../audio/levels'
import { duration, RATE } from './units'
import { FrameInput } from './Track'
import type { Render, TimelineStore } from './store'

export function Transport({
  store,
  render,
  locked,
  root,
}: {
  store: TimelineStore
  render: Render | undefined
  locked: boolean
  root: RefObject<HTMLElement | null>
}) {
  const masterFrames = useStore(store, (s) => s.recipe.masterFrames)
  const current = useRef(render)
  const meter = useRef<HTMLDivElement>(null)
  const reading = useRef<HTMLSpanElement>(null)
  const edit = useStore(store, (s) => s.edit)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const playingRef = useRef(false)
  const frameRef = useRef(0)
  const masterFramesRef = useRef(masterFrames)
  masterFramesRef.current = masterFrames
  const timeRef = useRef<HTMLSpanElement | null>(null)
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
    root.current?.style.setProperty('--playhead', 100 * Math.min(value / total, 1) + '%')
    if (timeRef.current) timeRef.current.textContent = `${duration(value)} / ${duration(total)}`
    if (seekRef.current) {
      seekRef.current.value = String(clamped)
      seekRef.current.setAttribute('aria-valuetext', duration(clamped))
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
    syncFrame(frameRef.current)
  }, [masterFrames])
  useEffect(() => () => player.close(), [player])
  function toggle() {
    setError(false)
    if (playing) player.pause()
    else void player.play()
  }
  return (
    <div
      className="mix-deck"
      tabIndex={0}
      role="group"
      aria-label="Playback. Space to play or pause"
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === ' ' && render) {
          e.preventDefault()
          if (!e.repeat) toggle()
        }
      }}
    >
      <div className="mix-line">
        <button type="button" disabled={!render} className="fc-btn fc-btn-primary" onClick={toggle}>
          {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
          {playing ? 'Pause mix' : 'Play mix'}
        </button>
        <button
          type="button"
          disabled={!render}
          className="fc-btn fc-btn-secondary"
          onClick={() => player.seek(0)}
        >
          Restart
        </button>
        <span ref={timeRef} className="sp-mono">
          {duration(frameRef.current)} / {duration(masterFrames)}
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
      <div className="mix-ruler">
        <span>Timeline</span>
        <div>
          <input
            ref={seekRef}
            type="range"
            aria-label="Seek mix"
            aria-valuetext={duration(Math.min(frameRef.current, masterFrames))}
            min={0}
            max={masterFrames}
            defaultValue={Math.min(frameRef.current, masterFrames)}
            disabled={!render}
            onChange={(e) => player.seek(e.target.valueAsNumber)}
          />
          <div className="mix-ticks">
            {[0, 1, 2, 3, 4].map((n) => (
              <span key={n}>{Number(((masterFrames * n) / 192000).toFixed(3))} s</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
