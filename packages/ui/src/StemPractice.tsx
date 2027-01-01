import { useEffect, useRef, useState } from 'react'
import { IconPause, IconPlay } from './Icons'
import { Instrument } from './SleevePrint'
import { formatAudioTime, Wave } from './Wave'
import { usePreview } from './preview'

const parts = [
  ['Drums', 'The drums set the pulse. Listen for the space between hits.'],
  ['Bass', 'The bass follows the beat and supplies the low notes.'],
  ['Keys', 'The keys add harmony above the rhythm section.'],
] as const

export function StemPractice() {
  const [channels, setChannels] = useState<Int16Array[]>([])
  const music = usePreview(buffers => {
    setChannels(buffers.map(buffer => Int16Array.from(buffer.getChannelData(0),
      sample => Math.round(Math.max(-1, Math.min(1, sample)) * 32767))))
  })
  const position = useRef(music.position)
  position.current = music.position
  const [seconds, seek] = useState(0)
  useEffect(() => {
    if (!music.playing) return
    const timer = window.setInterval(() => seek(position.current()), 150)
    return () => window.clearInterval(timer)
  }, [music.playing])

  return <section className="tu-audio" aria-label="Northstar preview">
    <div className="tu-row">
      <button type="button" className="fc-btn fc-btn-primary fc-btn-icon" aria-label={music.playing ? 'Pause preview' : 'Play preview'}
        onClick={() => void music.toggle()}>
        {music.playing ? <IconPause size={16} /> : <IconPlay size={16} />}
      </button>
      <input type="range" aria-label="Preview position" min="0" max={music.duration} value={seconds} step="0.1"
        onChange={e => { seek(e.currentTarget.valueAsNumber); music.seek(e.currentTarget.valueAsNumber) }} />
      <span>{formatAudioTime(seconds)} / {formatAudioTime(music.duration)}</span>
    </div>
    {parts.map(([name], i) => <button type="button" className="tu-part" key={name}
      aria-label={'Solo ' + name} aria-pressed={music.solo === i} onClick={() => music.audition(i)}>
      <Instrument index={i} />
      <strong>{name}</strong>
      <span>{channels[i] && <Wave pcm={channels[i]} count={104} played={seconds / music.duration} />}</span>
      {music.solo === i ? 'Full mix' : 'Solo'}
    </button>)}
    <p role="status">{music.error ? 'Preview unavailable. Press play to retry or continue without sound.' :
      parts[music.solo]?.[1] ?? 'All three stems play together. Select a part to isolate it.'}</p>
  </section>
}
