import {mixerKey} from '@stemproof/ui'
import { Overview } from './Overview'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { IconPlay, IconPause } from '@stemproof/ui'
import { timecode, type Picture } from './score'
import { getLimits, type Session, type Recording } from '../audio/arrange'
import { seconds } from './ArrangementLane'

const buffers = new WeakMap<Recording, AudioBuffer>()
function decode(ctx: AudioContext, s: Recording) {
  const cached = buffers.get(s)
  if (cached) return cached
  const buffer = ctx.createBuffer(s.channels, s.frames, 48000)
  const input = new DataView(s.pcm.buffer, s.pcm.byteOffset, s.pcm.length)
  for (let i = 0; i < s.channels; i++) {
    const channel = buffer.getChannelData(i)
    for (let j = 0; j < s.frames; j++) channel[j] = input.getInt16((j * s.channels + i) * 2, true) / 32768
  }
  buffers.set(s, buffer)
  return buffer
}
// Analyse each side independently. A mono downmix can hide peaks in
// hard-panned recordings or cancel opposite-phase stereo signals.
function levels(ctx: AudioContext, source: AudioNode) {
  const split = ctx.createChannelSplitter(2)
  source.connect(split)
  return [0, 1].map((i) => {
    const meter = ctx.createAnalyser()
    split.connect(meter, i)
    return meter
  })
}
function channel(ctx: AudioContext, output: AudioNode) {
  const split = ctx.createChannelSplitter(2)
  const merge = ctx.createChannelMerger(2)
  const gains = [0, 1].map((i) => {
    const gain = ctx.createGain()
    split.connect(gain, i)
    gain.connect(merge, 0, i)
    return gain
  })
  merge.connect(output)
  return { split, gains, meter: levels(ctx, merge), initialized: false }
}
const button = 'fc-btn fc-btn-sm fc-btn-secondary'
export function Transport({
  session,
  video, picture, clock, span,
  cue,
  active,
  board,
  solo,
  selected,
  zoom,
  setZoom,
  snap,
  setSnap,
}: {
  video: RefObject<HTMLVideoElement | null>
  clock: RefObject<number>
  picture: Picture | undefined
  span: number
  cue: { seconds: number; scrub?: boolean } | undefined
  session: Session
  active: boolean
  board: RefObject<HTMLDivElement | null>
  solo: number
  selected: number
  zoom: number
  setZoom: (n: number) => void
  snap: number
  setSnap: (n: number) => void
}) {
  const context = useRef<AudioContext | null>(null)
  useEffect(() => { jump(0); play(false) }, [picture?.url])
  const buses = useRef<ReturnType<typeof channel>[]>([])
  const [playing, play] = useState(false)
  const [position, seek] = useState(0)
  const [loop, cycle] = useState(false)
  const [clip, warn] = useState(false)
  const [error, report] = useState(false)
  const [revision, restart] = useState(0)
  const { sources, tracks, clips } = session
  const length = seconds(span)
  const chosen = clips[selected]
  const start = loop && chosen ? seconds(chosen.start) : 0
  const end = loop && chosen ? seconds(chosen.start + chosen.to - chosen.from) : length
  function jump(value: number) {
    clock.current = value
    seek(value)
    restart((n) => n + 1)
  }
  useEffect(() => {
    if (!cue) return
    cycle(false)
    if (!cue.scrub) play(false)
    jump(Math.min(cue.seconds, length))
    if (cue.scrub) return
    board.current?.querySelector<HTMLInputElement>('.ar-seek input')?.focus()
  }, [cue])
  function toggle() {
    if (playing) {
      play(false)
      return
    }
    try {
      board.current?.closest('main')?.querySelectorAll('audio').forEach(player=>player.pause())
      const ctx = (context.current ??= new AudioContext())
      void ctx.resume().catch(() => {
        report(true)
        play(false)
      })
      report(false)
      warn(false)
      play(true)
    } catch {
      report(true)
    }
  }
  useEffect(
    () => () => {
      void context.current?.close()
      context.current = null
    },
    [],
  )
  useEffect(() => {
    if (!active) play(false)
  }, [active])
  useEffect(() => {
    const root = board.current?.closest('main') ?? board.current
    const stop = (event: Event) => { if (event.target instanceof HTMLAudioElement) play(false) }
    root?.addEventListener('play', stop, true)
    return () => root?.removeEventListener('play', stop, true)
  }, [board])
  useEffect(() => {
    if (!active) return
    function key(e: KeyboardEvent) {
      const action=mixerKey(e)
      if(action==='Seek back'||action==='Seek forward'){
        e.preventDefault()
        jump(Math.max(start,Math.min(end,position+(action==='Seek back'?-1:1))))
      }else if(action==='Play or pause'){
        e.preventDefault()
        if(!e.repeat)toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    const ctx = context.current
    if (!ctx || !playing || !active) return
    const master = ctx.createGain()
    const masterMeters = levels(ctx, master)
    master.connect(ctx.destination)
    const channels = (buses.current = Array.from({ length: tracks.length }, () => channel(ctx, master)))
    const offset = clock.current >= end ? start : Math.max(start, clock.current)
    const decoded = sources.map((s) => decode(ctx, s))
    const when = ctx.currentTime + 0.015
    const nodes: AudioBufferSourceNode[] = []
    for (const c of clips) {
      const begin = Math.max(offset, seconds(c.start))
      const stop = Math.min(end, seconds(c.start + c.to - c.from))
      if (stop <= begin) continue
      const node = ctx.createBufferSource()
      node.buffer = decoded[c.source]!
      const bus = channels[c.track]!
      let signal: AudioNode = node
      if (c.fadeIn || c.fadeOut) {
        const envelope = ctx.createGain()
        signal = node.connect(envelope)
        const at = when + begin - offset
        const pos = Math.round(begin * 48000) - c.start
        const last = c.to - c.from - 1
        const rise = c.fadeIn ?? 0
        const fall = c.fadeOut ?? 0
        const level = pos < rise ? pos / rise : last - pos < fall ? (last - pos) / fall : 1
        envelope.gain.setValueAtTime(Math.max(0, level), at)
        if (pos < rise) envelope.gain.linearRampToValueAtTime(1, at + (rise - pos) / 48000)
        if (fall) {
          if (pos < last - fall) envelope.gain.setValueAtTime(1, at + (last - fall - pos) / 48000)
          envelope.gain.linearRampToValueAtTime(0, at + Math.max(0, last - pos) / 48000)
        }
      }
      if (node.buffer.numberOfChannels === 1) bus.gains.forEach((g) => signal.connect(g))
      else signal.connect(bus.split)
      node.start(when + begin - offset, seconds(c.from) + begin - seconds(c.start), stop - begin)
      nodes.push(node)
    }
    const samples = new Float32Array(masterMeters[0]!.fftSize)
    const meters = board.current?.querySelectorAll<HTMLMeterElement>('.ar-strip meter')
    function peak(m: AnalyserNode) {
      m.getFloatTimeDomainData(samples)
      let high = 0
      for (const v of samples) high = Math.max(high, Math.abs(v))
      return high
    }
    const film = video.current
    const filmEnd = (picture?.frames ?? 0) / 48000
    let disposed = false
    if (film) film.currentTime = Math.min(offset, filmEnd)
    if (film && offset < filmEnd) {
      void film.play().catch(() => {
        if (!disposed) { report(true); play(false) }
      })
    }
    const timer = setInterval(() => {
      const t = offset + Math.max(0, ctx.currentTime - when)
      if (film && !film.seeking) {
        if (t >= filmEnd && !film.paused) film.pause()
        else if (t < filmEnd && Math.abs(film.currentTime - t) > 0.08) film.currentTime = t
      }
      meters?.forEach((m, i) => {
        m.value = Math.max(...channels[i]!.meter.map(peak))
      })
      if (masterMeters.some((m) => peak(m) > 1)) warn(true)
      if (t >= end) {
        jump(start)
        if (!loop) play(false)
      } else {
        clock.current = t
        seek(t)
      }
    }, 32)
    return () => {
      disposed = true
      film?.pause()
      clearInterval(timer)
      nodes.forEach((n) => {
        n.stop()
        n.disconnect()
      })
      master.disconnect()
      meters?.forEach((m) => {
        m.value = 0
      })
    }
  }, [active, playing, clips, sources, tracks.length, start, end, loop, revision, board, picture?.url])
  useEffect(() => {
    const { unity, pan } = getLimits()
    tracks.forEach((t, i) => {
      const bus = buses.current[i]
      if (!bus) return
      const gain = t.mute || (solo >= 0 && solo !== i) ? 0 : t.gain / unity
      bus.gains.forEach((g, j) => {
        const value = gain * (1 - Math.max(0, j ? -t.pan : t.pan) / pan)
        if (bus.initialized) g.gain.setTargetAtTime(value, g.context.currentTime, 0.004)
        else g.gain.value = value
      })
      bus.initialized = true
    })
  }, [tracks, solo, playing, clips, sources, start, end, loop, revision, active])
  useEffect(() => {
    if (position > length) jump(length)
    const display = board.current?.querySelector('.picture-clock')
    if (display) display.textContent = timecode(Math.round(position * 48000))
    if (video.current && !playing) video.current.currentTime = Math.min(position, (picture?.frames ?? 0)/48000)
    board.current?.style.setProperty('--position', (100 * position) / length + '%')
  }, [position, length, board, playing, picture?.url])
  return (
    <div className="ar-live">
      <div className="ar-transport">
        <button
          className="fc-btn fc-btn-primary fc-btn-sm ar-play-btn"
          disabled={!active}
          onClick={toggle}
          aria-label={playing ? 'Pause preview' : 'Play mix'}
        >
          {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
        </button>
        <span className="sp-mono ar-timecode">{position.toFixed(2)} s</span>
        <div className="ar-seek">
          <Overview span={span} session={session} selected={selected} />
          <input
            aria-label="Playhead"
            className="ar-range-custom"
            type="range"
            min={0}
            max={length}
            step="0.01"
            value={position}
            onChange={(e) => jump(+e.target.value)}
          />
        </div>
        <div className="ar-transport-tools">
          <button className={button} disabled={!chosen} aria-pressed={loop} onClick={() => cycle(!loop)}>
            Loop clip
          </button>
          <button className={button} aria-label="Timeline zoom" onClick={() => setZoom(zoom === 4 ? 1 : zoom * 2)}>
            {zoom}×
          </button>
          <button className={button} onClick={() => setSnap(snap === 480 ? 4800 : snap === 4800 ? 24000 : 480)}>
            Snap {snap / 48000}s
          </button>
        </div>
      </div>
      {chosen && <button
        className="ar-locate"
        onClick={() => {
          const control = board.current?.querySelector<HTMLButtonElement>('.ar-clip[aria-pressed=true]')
          control?.scrollIntoView({ block: 'center', inline: 'nearest' })
          control?.focus({ preventScroll: true })
        }}
      >
        Show clip · {chosen.label || sources[chosen.source]?.name}
      </button>}
      {clip && <span role="status">Clipping detected. Lower channel gains.</span>}
      {error && <span role="alert">Preview unavailable. Render a draft to listen.</span>}
    </div>
  )
}
