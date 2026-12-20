import { useEffect, useRef, useState } from 'react'
import { IconPause, IconPlay, Wave, formatAudioTime } from '@stemproof/ui'
import type { normalize } from '../catalog/audioConvert'
import { RATE } from '../timeline/units'

export function Preview({ audio }: { audio: Awaited<ReturnType<typeof normalize>> }) {
  const player = useRef<HTMLAudioElement>(null)
  const [time, seek] = useState(0)
  const [playing, play] = useState(false)
  const [failed, fail] = useState(false)
  const duration = audio.frames / RATE
  useEffect(() => {
    const el = player.current!
    const path = URL.createObjectURL(new Blob([audio.wavBytes], { type: 'audio/wav' }))
    el.src = path
    return () => {
      el.pause()
      URL.revokeObjectURL(path)
    }
  }, [audio])

  return (
    <div className="release-preview">
      <audio ref={player} aria-label="Preview recording" onTimeUpdate={e => seek(e.currentTarget.currentTime)}
        onPlay={() => play(true)} onPause={e => {
          seek(e.currentTarget.currentTime)
          play(false)
        }} onEnded={() => { player.current!.currentTime = 0 }} />
      <button type="button" className="fc-btn fc-btn-primary fc-btn-icon" aria-label={playing ? 'Pause recording' : 'Play recording'}
        onClick={() => {
          fail(false)
          if (playing) {
            player.current!.pause()
            // Pause can precede the first timeupdate. Keep native range keys in sync.
            seek(player.current!.currentTime)
          }
          else void player.current?.play().catch(() => fail(true))
        }}>
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      <div className="release-seek">
        <Wave pcm={audio.pcm} count={220} played={time / duration} />
        <input type="range" min="0" max={duration} step="0.01" value={time} aria-label="Seek recording"
          aria-valuetext={formatAudioTime(time)} onChange={e => {
            player.current!.currentTime = e.currentTarget.valueAsNumber
            seek(e.currentTarget.valueAsNumber)
          }} />
      </div>
      <time className="sp-mono">{formatAudioTime(time)}</time>
      {failed && <p role="alert">Could not play the recording. Check your audio device.</p>}
    </div>
  )
}
