import { useEffect, useMemo, useRef, useState } from 'react'
import { amount, stems } from './Payments'
import type { Result } from './worker'
import cover from './session.png?inline'

function Wave({ pcm, count }: { pcm: Int16Array; count: number }) {
  const path = useMemo(() => {
    let points = ''
    for (let i = 0; i < count; i++) {
      let peak = 0
      for (let n = Math.floor(i * pcm.length / count); n < (i + 1) * pcm.length / count; n++) {
        peak = Math.max(peak, Math.abs(pcm[n]!))
      }
      const h = Math.max(.2, Math.sqrt(peak / 32768) * 15)
      points += `M${i * 2 + 1} ${15 - h}v${h * 2}`
    }
    return points
  }, [count, pcm])
  return <svg viewBox={`0 0 ${count * 2} 30`} preserveAspectRatio="none" aria-hidden="true"><path stroke="currentColor" d={path}/></svg>
}

function time(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}
export function usePlayer(result: Result | undefined) {
  const [solo, setSolo] = useState(-1)
  const [position, move] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, repeat] = useState(false)
  const [error, setError] = useState('')
  const source = useRef<AudioBufferSourceNode | null>(null)
  const context = useRef<AudioContext | null>(null)
  const animation = useRef(0)
  const audio = result?.audio
  const pcm = audio?.stems[solo] ?? audio?.master
  const duration = pcm ? pcm.length / (solo < 0 ? 96000 : 48000) : 0
  function stop() {
    cancelAnimationFrame(animation.current)
    source.current?.stop()
    source.current?.disconnect()
    source.current = null
    setPlaying(false)
  }
  useEffect(() => () => {
    cancelAnimationFrame(animation.current)
    source.current?.stop()
    void context.current?.close()
  }, [])
  function start(index: number, offset: number) {
    stop()
    if (!audio) return
    setError('')
    try {
      const ctx = context.current ??= new AudioContext()
      void ctx.resume().catch(() => { stop(); setError('Playback unavailable') })
      const samples = audio.stems[index] ?? audio.master
      const channels = index < 0 ? 2 : 1
      const buffer = ctx.createBuffer(channels, samples.length / channels, 48000)
      for (let c = 0; c < channels; c++) {
        const data = buffer.getChannelData(c)
        for (let i = 0; i < data.length; i++) data[i] = samples[i * channels + c]! / 32768
      }
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.loop = loop
      node.connect(ctx.destination)
      const from = offset < buffer.duration ? offset : 0
      const then = ctx.currentTime
      node.start(then, from)
      source.current = node
      setPlaying(true)
      node.onended = () => {
        if (source.current === node) { stop(); move(0) }
      }
      const tick = () => {
        if (source.current !== node) return
        move((ctx.currentTime - then + from) % buffer.duration)
        animation.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      stop()
      setError('Playback unavailable')
    }
  }
  function choose(index: number) {
    const next = solo === index ? -1 : index
    setSolo(next)
    start(next, position)
  }
  const tracks = audio?.stems.map((stem, i) =>
    <button key={i} className="track" aria-pressed={i === solo} onClick={() => choose(i)}>
      {stems[i]}<Wave pcm={stem} count={84}/><span>{i === solo ? 'Unsolo' : 'Solo'}</span>
    </button>)
  const controls = pcm && <div className="transport">
    <button className={'play' + (playing ? ' playing' : '')} aria-label={playing ? 'Pause' : 'Play'}
      onClick={() => playing ? stop() : start(solo, position)}/>
    <div className="now">{error || (stems[solo] ? stems[solo] + ' solo' : 'Full mix')}<br/><time className="numeric">{time(position)}</time></div>
    <div className="timeline">
      <Wave pcm={pcm} count={240}/>
      <i style={{ left: (position / duration) * 100 + '%' }}/>
      <input aria-label="Playback position" type="range" min={0} max={duration} step={.01} value={position}
        onChange={e => { const t = +e.target.value; move(t); if (playing) start(solo, t) }}/>
    </div>
    <time className="numeric">{time(duration)}</time>
    <button className="loop" aria-label="Loop" aria-pressed={loop} onClick={() => {
      repeat(!loop)
      if (source.current) source.current.loop = !loop
    }}><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M4 17v-3q0-6 6-6h15m-5-5 5 5-5 5M28 15v3q0 6-6 6H7m5-5-5 5 5 5"/></svg></button>
  </div>
  return { solo, choose, tracks, controls }
}

export function Sleeve({ result, reverse, player }: {
  result: Result | undefined; reverse: boolean; player: ReturnType<typeof usePlayer>
}) {
  const transfers = result?.report.context.transfers
  return <div className={'scene' + (player.solo >= 0 ? ' solo' : '') + (reverse ? ' reverse' : '')}>
    <div className="book">
      {stems.map((name,i) => {
        const t = transfers?.[i]
        const item = result?.manifest?.purchase.items[i]
        const payee = t?.payee ?? item?.payee
        const price = t?.stroops ?? item?.price
        return <div key={name} className={'panel' + (player.solo === i ? ' selected' : '')}>
          <button type="button" aria-label={'Solo ' + name} disabled={!result?.audio?.stems[i] || reverse}
            aria-pressed={i === player.solo} className="front" onClick={() => player.choose(i)}
            style={{ backgroundImage: 'url(' + cover + ')', backgroundPosition: (i * 50) + '% center' }}>
            <span>{name}</span>
          </button>
          <div className="back" aria-hidden={!reverse}>
            <small>{t ? 'Matched' : 'Claim'}</small><strong>{name}</strong>
            {payee && <small>{payee.slice(0,5)}…{payee.slice(-5)}</small>}
            <svg viewBox="0 0 140 140" stroke="currentColor" fill="none" strokeWidth=".9" aria-hidden>
              {Array.from({length: 24}, (_,j) => <ellipse key={j} cx="70" cy="70" rx={12+i*7} ry="64" transform={'rotate(' + j*(i+1)*2 + ' 70 70)'}/>)}
            </svg>
            <b>{price ? amount(price) : 'Unavailable'}</b>
          </div>
        </div>
      })}
    </div>
  </div>
}
