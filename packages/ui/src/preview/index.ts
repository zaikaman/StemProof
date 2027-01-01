import { useEffect, useRef, useState } from 'react'
import { previewAudioUrls } from '@stemproof/preview-audio'

// These previews come from the three synthesized fixtures. They never enter a review.
export function usePreview(onDecoded?: (buffers: AudioBuffer[]) => void) {
  const [playing, setPlaying] = useState(false)
  const [solo, setSolo] = useState(-1)
  const [duration, setDuration] = useState(15)
  const length = useRef(15)
  const sources = useRef<AudioBufferSourceNode[]>([])
  const started = useRef(0)
  const offset = useRef(0)
  const [error, setError] = useState(false)
  const context = useRef<AudioContext | null>(null)
  const gains = useRef<GainNode[]>([])
  const analyser = useRef<AnalyserNode | null>(null)
  const pending = useRef<Promise<void> | null>(null)
  const desired = useRef(false)
  const current = useRef(-1)

  useEffect(
    () => () => {
      desired.current = false
      void context.current?.close()
    },
    [],
  )

  function mix(index: number) {
    current.current = index
    setSolo(index)
    gains.current.forEach((gain, i) => {
      gain.gain.setTargetAtTime(index < 0 || index === i ? 1 : 0, gain.context.currentTime, 0.018)
    })
  }

  async function prepare(ctx: AudioContext) {
    const buffers = await Promise.all(
      previewAudioUrls.map(async (url) => {
        let buffer: ArrayBuffer
        if (url.startsWith('data:')) {
          const binary = atob(url.slice(url.indexOf(',') + 1))
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          buffer = bytes.buffer
        } else {
          const res = await fetch(url)
          if (!res.ok) throw new Error('Audio preview unavailable')
          buffer = await res.arrayBuffer()
        }
        return ctx.decodeAudioData(buffer)
      }),
    )
    if (ctx.state === 'closed') return
    onDecoded?.(buffers)
    const meter = ctx.createAnalyser()
    analyser.current = meter
    meter.fftSize = 256
    meter.smoothingTimeConstant = 0.72
    meter.connect(ctx.destination)
    gains.current = buffers.map((_, i) => {
      const gain = ctx.createGain()
      gain.gain.value = current.current < 0 || current.current === i ? 1 : 0
      gain.connect(meter)
      return gain
    })
    cue(ctx, buffers)
  }

  function cue(ctx: AudioContext, buffers: AudioBuffer[]) {
    const start = ctx.currentTime + 0.02
    for (const old of sources.current) old.stop(start)
    started.current = start
    sources.current = buffers.map((buffer, i) => {
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.loopEnd = length.current
      source.connect(gains.current[i]!)
      source.start(start, offset.current)
      return source
    })
  }

  function seek(seconds: number) {
    offset.current = Math.min(length.current, Math.max(0, seconds))
    if (context.current && sources.current.length) {
      cue(
        context.current,
        sources.current.map((source) => source.buffer!),
      )
    }
  }

  function edition(seconds: number, play = true) {
    length.current = seconds
    setDuration(seconds)
    seek(0)
    if (play && !desired.current) void toggle(true)
  }
  async function toggle(on = !desired.current) {
    desired.current = on
    setPlaying(on)
    setError(false)
    try {
      const ctx = (context.current ??= new AudioContext())
      if (on) {
        await ctx.resume()
        pending.current ??= prepare(ctx)
        await pending.current
      }
      if (!desired.current && ctx.state !== 'closed') await ctx.suspend()
    } catch {
      pending.current = null
      desired.current = false
      setPlaying(false)
      setError(true)
    }
  }

  return {
    playing,
    duration,
    edition,
    seek,
    position: () => {
      if (!sources.current.length) return offset.current
      const elapsed = Math.max(0, context.current!.currentTime - started.current)
      return (offset.current + elapsed) % length.current
    },
    solo,
    analyser,
    error,
    toggle,
    mix,
    audition: (i: number) => {
      mix(solo === i ? -1 : i)
      if (!desired.current) void toggle(true)
    },
  }
}
