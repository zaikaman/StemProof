import { useEffect, useRef, useState } from 'react'
import drums from './assets/drums.mp3?inline'
import bass from './assets/bass.mp3?inline'
import keys from './assets/keys.mp3?inline'

// These previews come from the three synthesized fixtures. They never enter a review.
export function usePreview() {
  const [playing, setPlaying] = useState(false)
  const [solo, setSolo] = useState(-1)
  const [duration, setDuration] = useState(15)
  const length = useRef(15)
  const sources = useRef<AudioBufferSourceNode[]>([])
  const started = useRef(0)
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
      [drums, bass, keys].map((url) => {
        const bytes = Uint8Array.from(atob(url.split(',')[1]!), (c) => c.charCodeAt(0))
        return ctx.decodeAudioData(bytes.buffer)
      }),
    )
    if (ctx.state === 'closed') return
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
      source.start(start)
      return source
    })
  }

  function edition(seconds: number, play = true) {
    length.current = seconds
    setDuration(seconds)
    if (context.current && sources.current.length) {
      cue(
        context.current,
        sources.current.map((source) => source.buffer!),
      )
    }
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
    position: () => Math.max(0, (context.current?.currentTime ?? 0) - started.current) % length.current,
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
