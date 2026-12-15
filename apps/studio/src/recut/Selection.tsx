import { useEffect, useMemo, useRef, useState } from 'react'
import { Instrument } from '@stemproof/ui'
import { transport } from '../audio/transport'
import { parts } from '../offers/wire'
import { duration } from '../timeline/units'
import { SIX_SECONDS } from './cut'
import type { Response } from './worker'

type Parent = Extract<Response, { action: 'opened' }>
type Preview = Extract<Response, { action: 'preview' }>

function Wave({ pcm }: { pcm: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current!
    const draw = () => {
      const width = node.width = Math.max(1, Math.round(node.clientWidth * window.devicePixelRatio))
      const height = node.height = Math.round(node.clientHeight * window.devicePixelRatio)
      const ctx = node.getContext('2d')!
      const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      const step = pcm.length / (4 * width)
      ctx.fillStyle = getComputedStyle(node).color
      for (let x = 0; x < width; x++) {
        let peak = 0
        for (let i = Math.floor(x * step); i < Math.floor((x + 1) * step); i++)
          peak = Math.max(peak, Math.abs(samples.getInt16(i * 4, true)))
        const h = Math.max(1, height * peak / 32768)
        ctx.fillRect(x, (height - h) / 2, 1, h)
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(node)
    return () => observer.disconnect()
  }, [pcm])
  return <canvas ref={canvas} className="w-full h-24 block text-teal-300" aria-hidden="true" />
}

export function Selection({ original, preview, start, change, disabled, active }: {
  original: Parent; preview: Preview | undefined; start: number; change: (frame: number) => void
  disabled: boolean; active: boolean
}) {
  const total = original.recipe.masterFrames
  const max = total - SIX_SECONDS
  const [frameInput, setFrameInput] = useState(String(start))

  const [which, setWhich] = useState<'original' | 'recut'>('original')
  const [state, setState] = useState({ frame: 0, playing: false })
  const [failed, setFailed] = useState(false)
  const player = useMemo(() => transport((frame, playing) => setState({ frame, playing }), () => setFailed(true)), [])
  useEffect(() => () => player.close(), [player])
  useEffect(() => { player.pause(); player.seek(0) }, [player, start, active])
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
        <span className="sp-mono">{duration(start)} – {duration(start + SIX_SECONDS)}</span>
      </div>
      <div className="relative overflow-hidden rounded-xl bg-[#101817]">
        <Wave pcm={original.pcm} />
        <div className="absolute inset-y-0 border-x-2 border-teal-200 bg-teal-200/15"
          style={{ left: 100 * start / total + '%', width: 100 * SIX_SECONDS / total + '%', boxShadow: '0 0 0 100vw #101817a6' }} />
        {state.frame > 0 && <div className="absolute inset-y-0 w-0.5 bg-white" style={{ left: 100 * position / total + '%' }} />}
      </div>
      <div className="flex gap-4 items-center mt-3">
        <input type="range" aria-label="Move selection" min={0} max={max} value={start}
          disabled={disabled} className="min-w-0 flex-1 accent-[var(--accent)]" onChange={e => { setFrameInput(e.target.value); change(e.target.valueAsNumber) }} />
        <label className="sp-field">Start frame
          <input type="number" min={0} max={max} step={1} disabled={disabled} className="sp-input sp-input-mono w-32"
            value={frameInput} required
            onChange={e => { setFrameInput(e.target.value); change(e.target.valueAsNumber) }} />
        </label>
      </div>
      <div className="flex items-center gap-3 flex-wrap mt-3">
        {(['original', 'recut'] as const).map(name => {
          const pcm = name === 'original' ? original.pcm : preview?.pcm
          return <button key={name} type="button" className="fc-btn fc-btn-secondary" disabled={!pcm}
            onClick={() => pcm && toggle(name, pcm)}>
            {which === name && state.playing ? 'Pause' : 'Play'} {name}
          </button>
        })}
        <span className="sp-mono">{duration(state.frame)} / {duration(which === 'original' ? total : SIX_SECONDS)}</span>
      </div>
      {failed && <p role="alert">Playback stopped. Check your audio device and try again.</p>}
      {preview && <>
        <div className="overflow-x-auto mt-4">
          <table className="sp-table">
            <thead><tr><th>Part</th><th>Source frames</th><th>Entrance</th><th>Gain Q16</th><th>Signal</th></tr></thead>
            <tbody>{preview.recipe.tracks.map((t, i) => {
              const old = original.recipe.tracks[i]!
              const changed = old.inFrame !== t.inFrame || old.outFrame !== t.outFrame
              return <tr key={i}>
                <td><span className="flex gap-2 items-center capitalize"><Instrument index={i} />{parts[i]}</span></td>
                <td>{changed ? 'Trimmed' : 'Kept'} [{t.inFrame}, {t.outFrame})</td>
                <td>{old.startFrame !== t.startFrame && old.startFrame + ' to '}{t.startFrame}</td>
                <td>{t.gainQ16}</td><td>{t.mute !== old.mute ? 'Excluded · ' : ''}{preview.signals[i]}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
        <p className="sp-field-hint mt-2">{SIX_SECONDS.toLocaleString()} frames · {preview.clipped} clipped · The original purchase covers this cut.</p>
      </>}
    </section>
  )
}
