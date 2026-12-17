import { useEffect, useMemo, useRef, useState } from 'react'
import { IconChevronDown, IconSliders, Instrument } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { parts } from '../export/wire'
import { duration, RATE, clamp } from '../timeline/units'
import { SIX_SECONDS } from './cut'
import type { Response } from './worker'

type Parent = Extract<Response, { action: 'opened' }>
type Preview = Extract<Response, { action: 'preview' }>

function Wave({ pcm }: { pcm: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current!
    const draw = () => {
      const width = (node.width = Math.max(1, Math.round(node.clientWidth * window.devicePixelRatio)))
      const height = (node.height = Math.round(node.clientHeight * window.devicePixelRatio))
      const ctx = node.getContext('2d')!
      const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      const step = pcm.length / (4 * width)
      ctx.fillStyle = getComputedStyle(node).color
      for (let x = 0; x < width; x++) {
        let peak = 0
        for (let i = Math.floor(x * step); i < Math.floor((x + 1) * step); i++)
          peak = Math.max(peak, Math.abs(samples.getInt16(i * 4, true)))
        const h = Math.max(1, (height * peak) / 32768)
        ctx.fillRect(x, (height - h) / 2, 1, h)
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(node)
    return () => observer.disconnect()
  }, [pcm])
  return <canvas ref={canvas} className="w-full h-24 block text-teal-300" aria-hidden="true" />
}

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
  const [state, setState] = useState({ frame: 0, playing: false })
  const [failed, setFailed] = useState(false)
  const player = useMemo(
    () =>
      transport(
        (frame, playing) => setState({ frame, playing }),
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
    if (which === name && state.playing) return player.pause()
    player.replace(pcm)
    if (which !== name) player.seek(0)
    setWhich(name)
    void player.play()
  }
  const position = (which === 'recut' ? start : 0) + state.frame
  return (
    <section className="fc-band">
      <div className="section-top mb-4">
        <h2>Six-second selection</h2>
        <span className="sp-mono">
          {duration(start)} – {duration(start + SIX_SECONDS)}
        </span>
      </div>
      <p className="sp-field-hint mb-3">
        Tap the waveform or drag the highlighted six seconds. Preview volume only changes what you hear.
      </p>
      <div
        className="relative mt-3 overflow-hidden rounded-xl bg-[#101817] cursor-grab touch-none"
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
          className="absolute inset-y-0 border-x-2 border-teal-200 bg-teal-200/15"
          style={{
            left: (100 * start) / total + '%',
            width: (100 * SIX_SECONDS) / total + '%',
            boxShadow: '0 0 0 100vw #101817a6',
          }}
        />
        {state.frame > 0 && (
          <div
            className="absolute inset-y-0 w-0.5 bg-white"
            style={{ left: (100 * position) / total + '%' }}
          />
        )}
      </div>
      <div className="flex gap-4 items-center mt-3">
        <input
          type="range"
          aria-label="Move selection"
          min={0}
          max={max}
          value={start}
          aria-valuetext={duration(start)}
          disabled={disabled}
          className="min-w-0 flex-1 accent-[var(--accent)]"
          onChange={(e) => move(e.target.valueAsNumber)}
        />
        <label className="sp-field">
          Start (seconds)
          <input
            type="number"
            min={0}
            max={max / RATE}
            step="any"
            disabled={disabled}
            className="sp-input sp-input-mono w-32"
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
      <div className="flex items-center gap-3 flex-wrap mt-3">
        {(['original', 'recut'] as const).map((name) => {
          const pcm = name === 'original' ? original.pcm : preview?.pcm
          return (
            <button
              key={name}
              type="button"
              className="fc-btn fc-btn-secondary"
              disabled={!pcm}
              onClick={() => pcm && toggle(name, pcm)}
            >
              {which === name && state.playing ? 'Pause' : 'Play'} {name}
            </button>
          )
        })}
        <span className="sp-mono">
          {duration(state.frame)} / {duration(which === 'original' ? total : SIX_SECONDS)}
        </span>
      </div>
      {failed && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          Playback stopped. Check your audio device and try again.
        </p>
      )}
      <label className="flex items-center flex-wrap gap-3 mt-4">
        Preview volume
        <input
          type="range"
          min={0}
          max={100}
          value={volume}
          className="accent-[var(--accent)]"
          onChange={(e) => {
            setVolume(e.target.valueAsNumber)
            player.volume(e.target.valueAsNumber / 100)
          }}
        />
        <span className="sp-mono">{volume}%</span>
      </label>
      {!!preview?.clipped && (
        <p role="alert" className="sp-alert sp-alert-warn mt-3">
          The preview clips. Check the loudest part before signing.
        </p>
      )}
      <div className="mt-4">
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <IconSliders size={14} />
          Advanced timing and levels
          <IconChevronDown size={14} />
        </button>
      </div>
      <div className="sp-card mt-3" hidden={!showAdvanced}>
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
