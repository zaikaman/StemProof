import { useEffect, useState } from 'react'
import { IconPause, IconPlay, WaveformSkeleton } from '@stemproof/ui'
import RenderWorker from './audio/renderWorker?worker&inline'
import { transport } from './audio/transport'
import { loadSource } from './media/sourceStore'
import type { Draft } from './orders/draft'
import { originalMix } from './orders/project'
import { encodeArrangement } from './timeline/recipe'
import { RATE } from './timeline/units'

function waveform(pcm: Uint8Array) {
  const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const bars = 100
  let path = ''
  for (let i = 0; i < bars; i++) {
    const end = Math.floor((i + 1) * pcm.length / (2 * bars))
    let peak = 0
    for (let j = Math.floor(i * pcm.length / (2 * bars)); j < end; j++) {
      peak = Math.max(peak, Math.abs(samples.getInt16(j * 2, true)))
    }
    const height = Math.max(0.5, peak / 2048)
    path += 'M' + (i * 3 + 1) + ' ' + (16 - height) + 'v' + height * 2
  }
  return path
}

// Only the selected draft reads audio blobs or starts a rendering worker.
export function DraftPreview({ draft }: { draft: Draft }) {
  const [error, fail] = useState('')
  const [mix, setMix] = useState<{ path: string; frames: number }>()
  const [{ frame, playing }, update] = useState({ frame: 0, playing: false })
  const [player] = useState(() => transport(
    (frame, playing) => update({ frame, playing }),
    () => fail('Check your audio output and reopen the preview.'),
  ))
  // The parent keys the preview by revision. An unrelated library refresh
  // should not restart the listener's playback.
  const [snapshot] = useState(draft)
  useEffect(() => {
    let closed = false
    let worker: Worker | undefined
    const unavailable = () => {
      if (!closed) fail('Preview unavailable. Resume the project and check the three recordings.')
    }
    async function prepare() {
      const files = await Promise.all(snapshot.digests.map(loadSource))
      if (closed) return
      worker = new RenderWorker()
      worker.onerror = unavailable
      worker.onmessage = ({ data }) => {
        if (closed) return
        if (data.error) return unavailable()
        const pcm: Uint8Array = data.pcm
        setMix({ path: waveform(pcm), frames: pcm.length / 4 })
        player.replace(pcm)
        void player.play()
      }
      worker.postMessage({ sources: files.map(file => file.pcm) })
      worker.postMessage({ recipe: encodeArrangement(snapshot.mix ?? originalMix(files), 0) })
    }
    void prepare().catch(unavailable)
    return () => {
      closed = true
      worker?.terminate()
      player.close()
    }
  }, [snapshot, player])
  if (error) return <p role="alert">{error}</p>
  if (!mix) return <WaveformSkeleton label="Preparing mix…" />
  return (
    <div className="draft-preview">
      <button type="button" className="fc-btn fc-btn-secondary fc-btn-icon"
        aria-label={playing ? 'Pause preview' : 'Play preview'}
        onClick={() => playing ? player.pause() : void player.play()}>
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      <svg viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true">
        <path d={mix.path} stroke="currentColor" strokeWidth="2" opacity=".36" />
        <path d={mix.path} stroke="var(--accent-hover)" strokeWidth="2"
          style={{ clipPath: 'inset(0 ' + (100 - frame / mix.frames * 100) + '% 0 0)' }} />
      </svg>
      <span>{(frame / RATE).toFixed(1)} / {(mix.frames / RATE).toFixed(1)} s</span>
    </div>
  )
}
