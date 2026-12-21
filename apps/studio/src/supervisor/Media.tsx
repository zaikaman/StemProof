import { useLayoutEffect, useRef, useState } from 'react'
import { IconUpload } from '@stemproof/ui'
import type { Cloud } from '../workspace/cloudFiles'
import type { usePicture } from '../timeline/Picture'
import type { Picture } from '../timeline/score'
import { RATE } from '../timeline/units'

const button = 'fc-btn fc-btn-secondary fc-btn-sm'
function jpeg(image: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 512 / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.8).split(',')[1]!
}

async function sample(picture: Picture, signal: AbortSignal) {
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  const images: { frame: number; data: string }[] = []
  function ready(event: 'loadeddata' | 'seeked') {
    return new Promise<void>((resolve, reject) => {
      const fail = () => {
        finish()
        reject(Error('Could not sample the video.'))
      }
      const done = () => {
        finish()
        resolve()
      }
      function finish() {
        signal.removeEventListener('abort', fail)
        video.removeEventListener(event, done)
        video.removeEventListener('error', fail)
      }
      signal.addEventListener('abort', fail, { once: true })
      video.addEventListener(event, done, { once: true })
      video.addEventListener('error', fail, { once: true })
    })
  }
  try {
    const opened = ready('loadeddata')
    video.src = picture.url
    await opened
    const count = Math.min(96, Math.max(2, Math.ceil(picture.frames / RATE) * 4))
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 18
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const changes: { frame: number; delta: number; previous: number }[] = []
    let last: Uint8ClampedArray | undefined
    async function seek(frame: number) {
      signal.throwIfAborted()
      if (video.currentTime === frame / RATE) return
      const moved = ready('seeked')
      video.currentTime = frame / RATE
      await moved
    }
    const times = new Set<number>()
    for (let i = 0; i < count; i++) {
      const frame = Math.floor((i * picture.frames) / count)
      await seek(frame)
      context.drawImage(video, 0, 0, 32, 18)
      const pixels = context.getImageData(0, 0, 32, 18).data
      if (last) {
        let delta = 0
        for (let j = 0; j < pixels.length; j++) delta += Math.abs(pixels[j]! - last[j]!)
        changes.push({ frame, delta, previous: Math.floor(((i - 1) * picture.frames) / count) })
      }
      if (i % Math.ceil(count / 6) === 0 || i === count - 1) times.add(frame)
      last = pixels
    }
    // Keep context before and after the largest observed visual discontinuities.
    for (const { frame, delta, previous } of changes.sort((a, b) => b.delta - a.delta)) {
      if (!delta || times.size >= 12) break
      times.add(frame)
      if (times.size < 12) times.add(previous)
    }
    for (const frame of [...times].sort((a, b) => a - b)) {
      await seek(frame)
      images.push({ frame, data: jpeg(video, video.videoWidth, video.videoHeight) })
    }
    return images
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}

type Cue = { frame: number; name: string }
type Props = {
  controls: ReturnType<typeof usePicture>
  send: Cloud['supervisor']
  suggest: (text: string) => void
}
export function Media({ controls, send, suggest }: Props) {
  const { picture } = controls
  const pending = useRef<AbortController | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [art, select] = useState<File>()
  const [hints, show] = useState<string[]>([])
  const [cues, set] = useState<Cue[]>([])
  const [fallback, allow] = useState(false)
  const [message, report] = useState('')
  const [source, via] = useState('')
  const [busy, wait] = useState(false)
  useLayoutEffect(() => () => pending.current?.abort(), [])
  function cancel() {
    pending.current?.abort()
    wait(false)
    report('')
  }
  async function share(kind: 'video' | 'artwork') {
    cancel()
    const controller = new AbortController()
    pending.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(110000)])
    wait(true)
    async function request(data: object) {
      const id = crypto.randomUUID()
      const r = await send(JSON.stringify({ id, ...data }), signal, 'media')
      const body = await r.json()
      signal.throwIfAborted()
      if (!r.ok) {
        if (body.error === 'quota') throw Error('Daily limit reached. Keep manual markers or retry tomorrow UTC.')
        if (body.error === 'session') throw Error('Reconnect your wallet.')
        if (body.error === 'refused') throw Error('Provider declined this request. No fallback sent.')
        if (body.error === 'media')
          throw Error('Could not decode this file on the server. Check FFmpeg and the file format.')
        if (body.error === 'provider' || body.error === 'timeout') return null
        throw Error('Media request unavailable. Try again later.')
      }
      if (body.id !== id) throw Error('Unexpected reply.')
      return body.proposal
    }
    try {
      if (kind === 'artwork' && art) {
        show([])
        report('Preparing artwork for Luna…')
        if (!['image/jpeg', 'image/png'].includes(art.type) || art.size > 4000000)
          throw Error('Choose a JPEG or PNG under 4 MB.')
        const image = await createImageBitmap(art)
        const data = jpeg(image, image.width, image.height)
        image.close()
        signal.throwIfAborted()
        const result = await request({ kind, data })
        if (!result) throw Error('No visual suggestions returned.')
        show(result)
      } else if (picture) {
        set([])
        report('Sending video to Gemini…')
        const bytes = new Uint8Array(await picture.file.arrayBuffer())
        signal.throwIfAborted()
        let binary = ''
        for (let i = 0; i < bytes.length; i += 16384)
          binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
        let response = await request({ kind, frames: picture.frames, data: btoa(binary) })
        let provider = 'Gemini'
        if (!response && fallback) {
          report('Gemini unavailable. Sampling frames for one Luna request…')
          const images = await sample(picture, signal)
          signal.throwIfAborted()
          response = await request({ kind: 'frames', images, frames: picture.frames })
          provider = 'Luna frames'
        }
        if (!response) throw Error('No usable cues. Your manual markers are unchanged.')
        via(provider)
        set(response)
      }
      report('')
    } catch (e) {
      if (!controller.signal.aborted) report(e instanceof Error ? e.message : 'Media unavailable.')
    } finally {
      if (!controller.signal.aborted) wait(false)
    }
  }
  return (
    <div className="sv-media">
      <p className="sv-note">
        Use nonconfidential material only. CheapKeyAI retention is unverified. Each send applies to this file and
        request only.
      </p>
      {picture && (
        <>
          <strong className="sv-summary-meta">
            {picture.file.name} · {picture.frames / RATE} s · {picture.file.size} bytes
          </strong>
          <label className="sv-check-tile">
            <input type="checkbox" checked={fallback} disabled={busy} onChange={(e) => allow(e.target.checked)} />
            <span>If Gemini fails, send up to 12 silent timestamped frames to Luna once</span>
          </label>
          {picture.file.type === 'video/mp4' && picture.file.size <= 3000000 ? (
            <button className={button} disabled={busy} onClick={() => share('video')}>
              Send MP4 including soundtrack to Gemini
            </button>
          ) : (
            <p className="sv-note">Keep manual markers or choose an MP4 up to 3 MB.</p>
          )}
          {cues.length > 0 && (
            <>
              <strong>{source} scene estimates · review against picture</strong>
              {cues.map((cue, i) => (
                <label className="sp-field" key={i}>
                  {cue.name} (s)
                  <input
                    className="sp-input"
                    type="number"
                    step="0.001"
                    min="0"
                    value={cue.frame / RATE}
                    onChange={(e) =>
                      set(
                        cues.map((c, j) =>
                          i === j ? { ...c, frame: Math.round(e.target.valueAsNumber * RATE) } : c,
                        ),
                      )
                    }
                  />
                </label>
              ))}
              <div className="sv-row">
                <button
                  className={button}
                  onClick={() => {
                    if (
                      cues.some(
                        (c, i) =>
                          !Number.isInteger(c.frame) ||
                          c.frame < 0 ||
                          c.frame >= picture.frames ||
                          (i > 0 && c.frame <= cues[i - 1]!.frame),
                      )
                    )
                      return report('Choose increasing cues inside the picture.')
                    const additions = cues
                      .filter((c) => !picture.markers.some((m) => m.frame === c.frame && m.kind === 'Scene'))
                      .map((c) => ({ ...c, kind: 'Scene' as const, name: source + ' · ' + c.name }))
                    controls.set({
                      ...picture,
                      markers: [...picture.markers, ...additions].sort((a, b) => a.frame - b.frame),
                    })
                    report('Added ' + additions.length + ' markers. Existing markers kept.')
                  }}
                >
                  Add reviewed markers
                </button>
                <button
                  className={button}
                  onClick={() => suggest(cues.map((c) => c.frame / RATE + ' s ' + c.name).join(', '))}
                >
                  Insert cues into request
                </button>
                <button className={button} onClick={() => set([])}>
                  Discard cues
                </button>
              </div>
            </>
          )}
        </>
      )}
      <label className="sv-file-drop">
        <span className="sv-file-drop-icon" aria-hidden="true">
          <IconUpload size={15} />
        </span>
        <span className="sv-file-drop-copy">
          <strong>Brand artwork · JPEG or PNG</strong>
          <span>{art ? art.name : 'Choose an image under 4 MB'}</span>
        </span>
        <input
          type="file"
          ref={fileInput}
          accept="image/jpeg,image/png"
          onChange={(e) => {
            cancel()
            select(e.target.files?.[0])
            show([])
          }}
        />
      </label>
      {art && (
        <div className="sv-row">
          <button className={button} disabled={busy} onClick={() => share('artwork')}>
            Send resized artwork to Luna
          </button>
          <button
            className={button}
            onClick={() => {
              cancel()
              if (fileInput.current) fileInput.current.value = ''
              select(undefined)
              show([])
            }}
          >
            Remove artwork
          </button>
        </div>
      )}
      {hints.length > 0 && (
        <>
          <p className="sv-note-card">Visual suggestions · {hints.join(', ')}</p>
          <button className={button} onClick={() => suggest(hints.join(', '))}>
            Insert preferences into request
          </button>
        </>
      )}
      {message && <p className="sv-status" role="status">{message}</p>}
      {busy && (
        <button className={button} onClick={cancel}>
          Cancel upload
        </button>
      )}
    </div>
  )
}
