import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { IconSliders, Instrument } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { parts } from '../export/wire'
import { duration, RATE, clamp } from '../timeline/units'
import { SIX_SECONDS } from './cut'
import type { Response } from './worker'

type Parent = Extract<Response, { action: 'opened' }>
type Preview = Extract<Response, { action: 'preview' }>

const isLittleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

const Wave = memo(function Wave({ pcm }: { pcm: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const sizeRef = useRef({ w: 0, h: 0 })
  useEffect(() => {
    const node = canvas.current!
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(node.clientWidth * dpr))
      const height = Math.max(1, Math.round(node.clientHeight * dpr))
      if (sizeRef.current.w !== width || sizeRef.current.h !== height) {
        node.width = width
        node.height = height
        sizeRef.current = { w: width, h: height }
      }
      const ctx = node.getContext('2d')!
      ctx.clearRect(0, 0, width, height)
      const step = pcm.length / (4 * width)
      ctx.fillStyle = getComputedStyle(node).color
      ctx.beginPath()
      const half = height / 32768
      if (isLittleEndian && pcm.byteOffset % 2 === 0) {
        const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2)
        for (let x = 0; x < width; x++) {
          let peak = 0
          const end = Math.floor((x + 1) * step)
          for (let i = Math.floor(x * step); i < end; i++) {
            const v = samples[i * 2]!
            const abs = v < 0 ? -v : v
            if (abs > peak) peak = abs
          }
          const h = Math.max(1, peak * half)
          ctx.rect(x, (height - h) / 2, 1, h)
        }
      } else {
        const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
        for (let x = 0; x < width; x++) {
          let peak = 0
          const end = Math.floor((x + 1) * step)
          for (let i = Math.floor(x * step); i < end; i++) {
            const v = Math.abs(samples.getInt16(i * 4, true))
            if (v > peak) peak = v
          }
          const h = Math.max(1, peak * half)
          ctx.rect(x, (height - h) / 2, 1, h)
        }
      }
      ctx.fill()
    }
    const observer = new ResizeObserver(draw)
    const theme = new MutationObserver(draw)
    observer.observe(node)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      observer.disconnect()
      theme.disconnect()
    }
  }, [pcm])
  return <canvas ref={canvas} className="w-full h-24 block text-[color:var(--accent-solid)]" aria-hidden="true" />
})

export function Selection({
  original,
  preview,
  start,
  change,
  disabled,
  active,
}: {
  original: Parent
  preview: Preview | undefined
  start: number
  change: (frame: number) => void
  disabled: boolean
  active: boolean
}) {
  const total = original.recipe.masterFrames
  const max = total - SIX_SECONDS
  const [frameInput, setFrameInput] = useState(String(start))
  const [showAdvanced, setShowAdvanced] = useState(false)

  const [seconds, setSeconds] = useState((start / RATE).toFixed(3))
  const [volume, setVolume] = useState(100)
  const grab = useRef<number | undefined>(undefined)
  function move(frame: number) {
    setFrameInput(String(frame))
    setSeconds((frame / RATE).toFixed(3))
    change(frame)
  }
  const [which, setWhich] = useState<'original' | 'recut'>('original')
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const playingRef = useRef(false)
  const frameRef = useRef(0)
  const whichRef = useRef(which)
  whichRef.current = which
  const startRef = useRef(start)
  startRef.current = start
  const timeRef = useRef<HTMLSpanElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)

  function syncPlayhead(frame: number) {
    frameRef.current = frame
    const activeWhich = whichRef.current
    const activeTotal = activeWhich === 'original' ? total : SIX_SECONDS
    if (timeRef.current) timeRef.current.textContent = `${duration(frame)} / ${duration(activeTotal)}`
    if (playheadRef.current) {
      if (frame > 0) {
        const pos = (activeWhich === 'recut' ? startRef.current : 0) + frame
        playheadRef.current.style.display = ''
        playheadRef.current.style.left = (100 * pos) / total + '%'
      } else {
        playheadRef.current.style.display = 'none'
      }
    }
  }

  const player = useMemo(
    () =>
      transport(
        (frame, isPlaying) => {
          syncPlayhead(frame)
          if (isPlaying !== playingRef.current) {
            playingRef.current = isPlaying
            setPlaying(isPlaying)
          }
        },
        () => setFailed(true),
      ),
    [],
  )
  useEffect(() => () => player.close(), [player])
  useEffect(() => {
    player.pause()
    player.seek(0)
  }, [player, start, active])
  function toggle(name: typeof which, pcm: Uint8Array) {
    setFailed(false)
    if (which === name && playing) return player.pause()
    player.replace(pcm)
    if (which !== name) player.seek(0)
    whichRef.current = name
    setWhich(name)
    syncPlayhead(frameRef.current)
    void player.play()
  }
  return (
    <section className="rc-deck">
      <div className="rc-deck-head">
        <h2>Six-second selection</h2>
        <span className="rc-window-pill">
          {duration(start)} – {duration(start + SIX_SECONDS)}
        </span>
      </div>
      <p className="sp-field-hint" style={{ margin: 0 }}>
        Tap the waveform or drag the highlighted six seconds. Preview volume only changes what you hear.
      </p>
      <div
        className="rc-waveform"
        onPointerDown={(e) => {
          if (disabled || !e.isPrimary || e.button !== 0) return
          const node = e.currentTarget
          node.setPointerCapture(e.pointerId)
          const box = node.getBoundingClientRect()
          const point = ((e.clientX - box.left) * total) / box.width
          if (point >= start && point <= start + SIX_SECONDS) grab.current = point - start
          else {
            grab.current = SIX_SECONDS / 2
            move(clamp(point - grab.current, 0, max))
          }
        }}
        onLostPointerCapture={() => {
          grab.current = undefined
        }}
        onPointerMove={(e) => {
          if (disabled || grab.current === undefined || !e.currentTarget.hasPointerCapture(e.pointerId))
            return
          const box = e.currentTarget.getBoundingClientRect()
          move(clamp(((e.clientX - box.left) * total) / box.width - grab.current, 0, max))
        }}
      >
        <Wave pcm={original.pcm} />
        <div
          className="absolute inset-y-0 border-x-2 border-[var(--accent-solid)] bg-[var(--accent-12)]"
          style={{
            left: (100 * start) / total + '%',
            width: (100 * SIX_SECONDS) / total + '%',
            boxShadow: '0 0 0 100vw var(--audio-shade)',
          }}
        />
        <div
          ref={playheadRef}
          className="absolute inset-y-0 w-0.5 bg-[var(--ink)]"
          style={{ display: 'none' }}
        />
      </div>
      <div className="rc-scrub-row">
        <input
          type="range"
          aria-label="Move selection"
          min={0}
          max={max}
          value={start}
          aria-valuetext={duration(start)}
          disabled={disabled}
          className="rc-scrub-slider"
          onChange={(e) => move(e.target.valueAsNumber)}
        />
        <label className="rc-start-field">
          Start (seconds)
          <input
            type="number"
            min={0}
            max={max / RATE}
            step="any"
            disabled={disabled}
            className="sp-input"
            value={seconds}
            required
            onChange={(e) => {
              const frame = Math.round(e.target.valueAsNumber * RATE)
              setSeconds(e.target.value)
              setFrameInput(Number.isFinite(frame) ? String(frame) : '')
              change(frame)
            }}
          />
        </label>
      </div>
      <div className="rc-transport">
        <div className="rc-transport-left">
          {(['original', 'recut'] as const).map((name) => {
            const pcm = name === 'original' ? original.pcm : preview?.pcm
            return (
              <button
                key={name}
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                data-active={which === name ? 'true' : undefined}
                disabled={!pcm}
                onClick={() => pcm && toggle(name, pcm)}
              >
                {which === name && playing ? 'Pause' : 'Play'} {name}
              </button>
            )
          })}
          <span ref={timeRef} className="rc-timecode">
            {duration(frameRef.current)} / {duration(which === 'original' ? total : SIX_SECONDS)}
          </span>
        </div>
        <label className="rc-volume">
          Preview volume
          <input
            type="range"
            min={0}
            max={100}
            value={volume}
            onChange={(e) => {
              setVolume(e.target.valueAsNumber)
              player.volume(e.target.valueAsNumber / 100)
            }}
          />
          <span className="sp-mono">{volume}%</span>
        </label>
      </div>
      {failed && (
        <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>
          Playback stopped. Check your audio device and try again.
        </p>
      )}
      {!!preview?.clipped && (
        <p role="alert" className="sp-alert sp-alert-warn" style={{ margin: 0 }}>
          The preview clips. Check the loudest part before signing.
        </p>
      )}
      <div>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <IconSliders size={14} />
          {showAdvanced ? 'Hide precision controls' : 'Advanced timing and levels'}
        </button>
      </div>
      <div className="rc-advanced" hidden={!showAdvanced}>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <strong>Precision frame &amp; gain readout</strong>
              <p className="sp-field-hint">Exact 48 kHz sample position for this 6-second recut.</p>
            </div>
            <label className="sp-field w-36">
              Start frame
              <input
                type="number"
                min={0}
                max={max}
                step={1}
                disabled={disabled}
                className="sp-input sp-input-mono"
                value={frameInput}
                required
                onChange={(e) => {
                  setFrameInput(e.target.value)
                  setSeconds(
                    Number.isFinite(e.target.valueAsNumber) ? (e.target.valueAsNumber / RATE).toFixed(3) : '',
                  )
                  change(e.target.valueAsNumber)
                }}
              />
            </label>
          </div>
          {preview && (
            <>
              <div className="overflow-x-auto mt-4">
                <table className="sp-table">
                  <thead>
                    <tr>
                      <th>Part</th>
                      <th>Source frames</th>
                      <th>Entrance</th>
                      <th>Gain Q16</th>
                      <th>Signal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.recipe.tracks.map((t, i) => {
                      const old = original.recipe.tracks[i]!
                      const changed = old.inFrame !== t.inFrame || old.outFrame !== t.outFrame
                      return (
                        <tr key={i}>
                          <td>
                            <span className="flex gap-2 items-center capitalize">
                              <Instrument index={i} />
                              {parts[i]}
                            </span>
                          </td>
                          <td className="sp-mono">
                            {changed ? 'Trimmed' : 'Kept'} [{t.inFrame}, {t.outFrame})
                          </td>
                          <td className="sp-mono">
                            {old.startFrame !== t.startFrame && old.startFrame + ' to '}
                            {t.startFrame}
                          </td>
                          <td className="sp-mono">{t.gainQ16}</td>
                          <td>
                            {t.mute !== old.mute ? 'Excluded · ' : ''}
                            {preview.signals[i]}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="sp-field-hint mt-3">
                {SIX_SECONDS.toLocaleString()} frames · {preview.clipped} clipped · The original purchase covers
                this cut.
              </p>
            </>
          )}
        </div>
    </section>
  )
}
