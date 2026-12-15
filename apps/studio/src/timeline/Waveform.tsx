import { useEffect, useRef, type PointerEvent } from 'react'
import { sourcePeaks } from '@stemproof/generated/stemproof.js'
import type { Track } from '../orders/project'
import type { TimelineStore } from './store'
import { endFrame, trimIn } from './commands'

type Props = {
  pcm: Uint8Array
  track: Track
  frames: number
  store: TimelineStore
  slot: number
  flags: number
}
export function Waveform({ pcm, track, frames, store, slot, flags }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; start: Track; edge: string } | null>(null)
  const { inFrame, outFrame, startFrame, mute } = track
  useEffect(() => {
    const el = canvas.current!
    const draw = () => {
      const scale = window.devicePixelRatio || 1
      const w = (el.width = Math.max(1, Math.round(el.clientWidth * scale)))
      const h = (el.height = Math.max(1, Math.round(el.clientHeight * scale)))
      const bucket = Math.max(1, Math.ceil(frames / Math.min(w, 16384)))
      const peaks = sourcePeaks(pcm.subarray(inFrame * 2, outFrame * 2), bucket)
      const ctx = el.getContext('2d')!
      ctx.fillStyle = getComputedStyle(el).color
      for (let i = 0; i < peaks.length; i += 2) {
        const x = startFrame + (i / 2) * bucket
        const top = ((32768 - peaks[i + 1]!) * h) / 65536
        ctx.fillRect(
          (x * w) / frames,
          top,
          Math.max(1, (Math.min(bucket, startFrame + outFrame - inFrame - x) * w) / frames),
          Math.max(1, ((peaks[i + 1]! - peaks[i]!) * h) / 65536),
        )
      }
    }
    const resize = new ResizeObserver(draw)
    const theme = new MutationObserver(draw)
    resize.observe(el)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    draw()
    return () => {
      resize.disconnect()
      theme.disconnect()
    }
  }, [pcm, inFrame, outFrame, startFrame, mute, frames])
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const { x, start, edge } = drag.current
    const delta = Math.round(((e.clientX - x) * frames) / e.currentTarget.clientWidth)
    const edit = store.getState().edit
    if (edge === 'in') {
      edit(slot, trimIn(start, delta, flags))
    } else if (edge === 'out') edit(slot, { outFrame: start.outFrame + delta })
    else edit(slot, { startFrame: start.startFrame + delta })
  }
  return (
    <div
      className="mix-wave"
      aria-hidden="true"
      data-muted={mute}
      onPointerDown={(e) => {
        if (!flags || e.button !== 0 || drag.current) return
        const edge = (e.target as HTMLElement).dataset.edge ?? 'move'
        if (edge === 'move' && !(flags & 8)) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, start: track, edge }
        store.getState().begin()
      }}
      onPointerMove={move}
      onLostPointerCapture={() => {
        drag.current = null
        store.getState().end()
      }}
    >
      <div
        className="mix-range"
        style={{
          left: (100 * startFrame) / frames + '%',
          right: 100 - (100 * endFrame(track)) / frames + '%',
          cursor: flags & 8 ? 'grab' : 'default',
        }}
      >
        {!!(flags & 4) && (
          <>
            <i data-edge="in" />
            <i data-edge="out" />
          </>
        )}
      </div>
      <canvas ref={canvas} />
      <div className="mix-head" />
    </div>
  )
}
