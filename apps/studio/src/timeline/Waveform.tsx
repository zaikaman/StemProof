import { memo, useEffect, useRef, type PointerEvent } from 'react'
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
export const Waveform = memo(function Waveform({ pcm, track, frames, store, slot, flags }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; start: Track; edge: string } | null>(null)
  const sizeRef = useRef({ w: 0, h: 0 })
  const colorRef = useRef('')
  const peaksCache = useRef<{
    pcm: Uint8Array
    inFrame: number
    outFrame: number
    bucket: number
    peaks: Int16Array
  } | null>(null)
  const drawRef = useRef<() => void>(() => {})
  const { inFrame, outFrame, startFrame, mute } = track

  drawRef.current = () => {
    const el = canvas.current
    if (!el) return
    const scale = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(el.clientWidth * scale))
    const h = Math.max(1, Math.round(el.clientHeight * scale))
    if (sizeRef.current.w !== w || sizeRef.current.h !== h) {
      el.width = w
      el.height = h
      sizeRef.current = { w, h }
    }
    const ctx = el.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    const bucket = Math.max(1, Math.ceil(frames / Math.min(w, 16384)))
    let cached = peaksCache.current
    if (
      !cached ||
      cached.pcm !== pcm ||
      cached.inFrame !== inFrame ||
      cached.outFrame !== outFrame ||
      cached.bucket !== bucket
    ) {
      cached = {
        pcm,
        inFrame,
        outFrame,
        bucket,
        peaks: sourcePeaks(pcm.subarray(inFrame * 2, outFrame * 2), bucket),
      }
      peaksCache.current = cached
    }
    const peaks = cached.peaks
    if (!colorRef.current) colorRef.current = getComputedStyle(el).color
    ctx.fillStyle = colorRef.current
    ctx.beginPath()
    const halfH = h / 65536
    const xScale = w / frames
    const maxSpan = startFrame + outFrame - inFrame
    for (let i = 0; i < peaks.length; i += 2) {
      const x = startFrame + (i / 2) * bucket
      const lo = peaks[i]!
      const hi = peaks[i + 1]!
      const top = (32768 - hi) * halfH
      const rectW = Math.max(1, Math.min(bucket, maxSpan - x) * xScale)
      const rectH = Math.max(1, (hi - lo) * halfH)
      ctx.rect(x * xScale, top, rectW, rectH)
    }
    ctx.fill()
  }

  useEffect(() => {
    const el = canvas.current!
    colorRef.current = getComputedStyle(el).color
    const resize = new ResizeObserver(() => drawRef.current())
    const theme = new MutationObserver(() => {
      colorRef.current = getComputedStyle(el).color
      drawRef.current()
    })
    resize.observe(el)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      resize.disconnect()
      theme.disconnect()
    }
  }, [])

  useEffect(() => {
    colorRef.current = getComputedStyle(canvas.current!).color
    drawRef.current()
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
})
