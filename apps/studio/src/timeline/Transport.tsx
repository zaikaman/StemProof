import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { IconPause, IconPlay, LoadingNote } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { duration } from './units'
import { FrameInput } from './Track'
import type { TimelineStore } from './store'

export function Transport({
  store,
  locked,
  root,
}: {
  store: TimelineStore
  locked: boolean
  root: RefObject<HTMLElement | null>
}) {
  const {
    recipe: { masterFrames },
    render,
    edit,
  } = useStore(store)
  const [frame, position] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const player = useMemo(
    () =>
      transport(
        (value, running) => {
          position(value)
          setPlaying(running)
        },
        () => setError(true),
      ),
    [],
  )
  useLayoutEffect(() => {
    player.replace(render?.pcm)
  }, [player, render])
  useLayoutEffect(() => {
    root.current?.style.setProperty('--playhead', 100 * Math.min(frame / masterFrames, 1) + '%')
  }, [frame, masterFrames, root])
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
        <span className="sp-mono">
          {duration(frame)} / {duration(masterFrames)}
        </span>
        <span className={render?.clipped ? 'mix-clip' : ''}>
          {render ? (
            render.clipped ? 'Clipping detected. Lower the volume.' : 'No clipping'
          ) : (
            <LoadingNote as="span" compact label="Rendering…" />
          )}
        </span>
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
            type="range"
            aria-label="Seek mix"
            aria-valuetext={duration(Math.min(frame, masterFrames))}
            min={0}
            max={masterFrames}
            value={Math.min(frame, masterFrames)}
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
