import { useCallback, useEffect, useRef, useState } from 'react'
import { audio, issue, type Stem } from '../catalog/api'
import { RATE } from '../timeline/units'

export interface AuditionController {
  samples: Int16Array | null
  activeId: string | null
  loadingId: string | null
  playing: boolean
  currentTime: number
  duration: number
  error: string
  toggle: (stem: Stem) => void
  stop: () => void
}

interface Preview {
  buffer: AudioBuffer
  peaks: Int16Array
}

function pcmToMonoBuffer(context: AudioContext, pcm: Uint8Array): Preview {
  const frameCount = Math.floor(pcm.byteLength / 2)
  const buffer = context.createBuffer(1, frameCount, RATE)
  const channel = buffer.getChannelData(0)
  const view = new DataView(pcm.buffer, pcm.byteOffset, frameCount * 2)
  const peaks = new Int16Array(140)
  const scale = 1 / 32768
  for (let i = 0; i < frameCount; i++) {
    const sample = view.getInt16(i * 2, true)
    channel[i] = sample * scale
    const bucket = Math.floor(i * peaks.length / frameCount)
    if (Math.abs(sample) > Math.abs(peaks[bucket]!)) peaks[bucket] = sample
  }
  return { buffer, peaks }
}

export function useAudition(): AuditionController {
  const contextRef = useRef<AudioContext | null>(null)
  const nodeRef = useRef<AudioBufferSourceNode | null>(null)
  const rafRef = useRef<number>(0)
  const startTimeRef = useRef<number>(0)
  const offsetRef = useRef<number>(0)
  const durationRef = useRef<number>(0)
  const generationRef = useRef<number>(0)
  const activeIdRef = useRef<string | null>(null)
  const playingRef = useRef<boolean>(false)
  const bufferCacheRef = useRef<Map<string, Preview>>(new Map())

  const [samples, setSamples] = useState<Int16Array | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [error, setError] = useState('')

  const stopNode = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    const node = nodeRef.current
    if (node) {
      node.onended = null
      try {
        node.stop()
      } catch {
        /* Already stopped */
      }
      node.disconnect()
      nodeRef.current = null
    }
  }, [])

  const stop = useCallback(() => {
    generationRef.current += 1
    stopNode()
    activeIdRef.current = null
    playingRef.current = false
    offsetRef.current = 0
    durationRef.current = 0
    setLoadingId(null)
    setSamples(null)
    setActiveId(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
  }, [stopNode])

  const tick = useCallback(() => {
    const ctx = contextRef.current
    if (!ctx || !nodeRef.current || !playingRef.current) return
    const elapsed = Math.min(
      durationRef.current,
      offsetRef.current + Math.max(0, ctx.currentTime - startTimeRef.current),
    )
    setCurrentTime(elapsed)
    rafRef.current = requestAnimationFrame(tick)
  }, [])

  const toggle = useCallback(
    (stem: Stem) => {
      setError('')
      // Pause currently playing stem
      if (activeIdRef.current === stem.id && playingRef.current) {
        const ctx = contextRef.current
        if (ctx) {
          offsetRef.current = Math.min(
            durationRef.current,
            offsetRef.current + Math.max(0, ctx.currentTime - startTimeRef.current),
          )
        }
        stopNode()
        playingRef.current = false
        setPlaying(false)
        setCurrentTime(offsetRef.current)
        return
      }

      const requestGen = ++generationRef.current
      const sameStem = activeIdRef.current === stem.id
      const resumeAt = sameStem && offsetRef.current < durationRef.current ? offsetRef.current : 0
      stopNode()
      activeIdRef.current = stem.id
      offsetRef.current = resumeAt
      if (!sameStem) {
        setSamples(null)
        setCurrentTime(0)
        setDuration(0)
        setLoadingId(null)
      }
      setActiveId(stem.id)
      setPlaying(false)
      playingRef.current = false

      const startPlayback = async () => {
        try {
          if (!contextRef.current) {
            contextRef.current = new AudioContext()
          }
          const ctx = contextRef.current
          if (ctx.state !== 'running') {
            await ctx.resume()
          }
          if (generationRef.current !== requestGen) return

          let preview = bufferCacheRef.current.get(stem.id)
          if (!preview) {
            setLoadingId(stem.id)
            const source = await audio(stem)
            if (generationRef.current !== requestGen) return
            preview = pcmToMonoBuffer(ctx, source.pcm)
            bufferCacheRef.current.set(stem.id, preview)
            setLoadingId(null)
          }

          setSamples(preview.peaks)
          durationRef.current = preview.buffer.duration
          setDuration(preview.buffer.duration)

          const nextNode = ctx.createBufferSource()
          nextNode.buffer = preview.buffer
          nextNode.connect(ctx.destination)
          nextNode.onended = () => {
            if (nodeRef.current === nextNode && generationRef.current === requestGen) {
              cancelAnimationFrame(rafRef.current)
              nodeRef.current = null
              playingRef.current = false
              offsetRef.current = 0
              setPlaying(false)
              setCurrentTime(0)
            }
          }
          startTimeRef.current = ctx.currentTime
          nextNode.start(0, resumeAt)
          nodeRef.current = nextNode
          playingRef.current = true
          setPlaying(true)
          rafRef.current = requestAnimationFrame(tick)
        } catch (err) {
          if (generationRef.current !== requestGen) return
          setLoadingId(null)
          playingRef.current = false
          setPlaying(false)
          setError(issue(err))
        }
      }

      void startPlayback()
    },
    [stopNode, tick],
  )

  useEffect(() => {
    return () => {
      generationRef.current += 1
      stopNode()
      const ctx = contextRef.current
      contextRef.current = null
      if (ctx) {
        void ctx.close().catch(() => {})
      }
    }
  }, [stopNode])

  return {
    samples,
    activeId,
    loadingId,
    playing,
    currentTime,
    duration,
    error,
    toggle,
    stop,
  }
}
