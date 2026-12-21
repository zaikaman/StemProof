import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { IconDownload, IconInfo, IconX } from '@stemproof/ui'
import { getLimits, type Session } from '../audio/arrange'
import { duck, exportCues, timecode, type Picture, type Marker } from './score'
import './picture.css'

const button = 'fc-btn fc-btn-sm fc-btn-secondary'

function unload(video: HTMLVideoElement) {
  video.pause()
  video.removeAttribute('src')
  video.load()
}

export function usePicture(id: string) {
  const [picture, set] = useState<Picture>()
  const [message, report] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    set(undefined)
    report('')
    return () => pending.current?.abort()
  }, [id])
  useEffect(() => () => {
    if (picture) URL.revokeObjectURL(picture.url)
  }, [picture?.url])
  function open(file: File) {
    pending.current?.abort()
    const controller = pending.current = new AbortController()
    const probe = document.createElement('video')
    const url = URL.createObjectURL(file)
    report('Opening local video…')
    const timer = setTimeout(() => controller.abort(), 20000)
    function finish(accepted: boolean) {
      clearTimeout(timer)
      pending.current = null
      probe.onloadeddata = probe.onerror = null
      unload(probe)
      if (!accepted) URL.revokeObjectURL(url)
    }
    controller.signal.onabort = () => {
      finish(false)
      report('Could not open the video. Try a browser-compatible MP4 or WebM up to 120 seconds.')
    }
    probe.muted = true
    probe.playsInline = true
    probe.onloadeddata = () => {
      const frames = Math.round(probe.duration * 48000)
      if (!probe.videoWidth || !Number.isFinite(frames) || frames < 1 || frames > getLimits().frames)
        return controller.abort()
      finish(true)
      report('')
      set({ file, url, frames, markers: [] })
    }
    probe.onerror = () => controller.abort()
    probe.src = url
  }
  return { picture, set, video, open, message, report }
}

type Controls = ReturnType<typeof usePicture>
export function Monitor({ controls, session, selected, update, project, position, jump }: {
  controls: Controls; session: Session; selected: number; update: (s: Session) => void
  project: string; position: RefObject<number>; jump: (frame: number) => void
}) {
  const { picture, video, set, report } = controls
  const [volume, level] = useState(1)
  const [muted, mute] = useState(false)
  const [name, label] = useState('')
  const [start, markIn] = useState('0')
  const [end, markOut] = useState('')
  const [amount, reduce] = useState(25)
  const [duckStatus, describe] = useState<{ mix: Session; message: string }>()
  if (!picture) return null
  const clip = session.clips[selected]
  const frame = () => Math.min(picture.frames, Math.round(position.current * 48000))
  const volumePct = Math.round(volume * 100)
  function add(kind: Marker['kind']) {
    const item = { frame: frame(), name: name.trim() || kind, kind }
    const markers = picture!.markers.filter(m => m.frame !== item.frame || m.kind !== kind)
    set({ ...picture!, markers: [...markers, item].sort((a,b) => a.frame - b.frame) })
    label('')
  }
  return (
    <div className="picture">
      <div className="picture-screen">
        <video
          ref={video}
          src={picture.url}
          playsInline
          muted={muted}
          aria-label="Local video reference"
          onError={() => report('Video decoding failed. Replace the reference with a compatible video.')}
        />
        <div className="picture-hud">
          <span className="picture-hud-tag">Reference</span>
          <span className="sp-mono picture-clock">00:00.000</span>
        </div>
      </div>

      <div className="picture-tools">
        <div className="picture-head">
          <div className="picture-file">
            <strong title={picture.file.name}>{picture.file.name}</strong>
            <span className="picture-meta">{timecode(picture.frames)} · Local playback</span>
          </div>
          <button
            className={button + ' picture-remove'}
            onClick={() => { set(undefined); report('') }}
          >
            Remove video
          </button>
        </div>

        <div className="picture-section picture-audio">
          <button
            className={button + ' picture-mute'}
            aria-pressed={muted}
            onClick={() => mute(!muted)}
          >
            {muted ? 'Unmute original' : 'Mute original'}
          </button>
          <input
            className="picture-fader"
            aria-label="Original soundtrack volume"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={volume}
            style={{ '--fill': `${volumePct}%` } as CSSProperties}
            onChange={e => { level(+e.target.value); video.current!.volume = +e.target.value }}
          />
          <span className="sp-mono picture-vol">{volumePct}%</span>
        </div>

        <div className="picture-section picture-markers-box">
          <div className="picture-row picture-marker-add">
            <input
              className="sp-input"
              aria-label="Marker name"
              placeholder="Marker name"
              maxLength={64}
              value={name}
              onChange={e => label(e.target.value)}
            />
            <div className="picture-mark-btns">
              <button className={button} onClick={() => add('Scene')}>+ Scene</button>
              <button className={button} onClick={() => add('Beat')}>+ Beat</button>
            </div>
          </div>

          {picture.markers.length > 0 && (
            <div className="picture-list" aria-label="Picture markers">
              {picture.markers.map(m => (
                <div key={m.kind + m.frame} className="picture-marker-item" data-kind={m.kind}>
                  <button
                    className="picture-link"
                    title={m.kind + ' · ' + m.name}
                    onClick={() => jump(m.frame)}
                  >
                    <span className="picture-marker-dot" data-kind={m.kind} aria-hidden="true" />
                    <span className="sp-mono picture-marker-time">{timecode(m.frame)}</span>
                    <span className="picture-marker-name">{m.name}</span>
                  </button>
                  <div className="picture-marker-actions">
                    {clip && (
                      <button
                        className={button}
                        disabled={
                          m.frame + clip.to - clip.from > getLimits().frames ||
                          (!!m.frame && !((session.sources[clip.source]!.listing?.grant.allowedFlags ?? 1023) & 8))
                        }
                        onClick={() => update({ ...session, clips: session.clips.map(c => c === clip ? { ...c, start: m.frame } : c) })}
                      >
                        Snap clip
                      </button>
                    )}
                    <button
                      className={button + ' picture-del'}
                      aria-label={'Delete marker ' + m.name}
                      onClick={() => set({ ...picture, markers: picture.markers.filter(item => item !== m) })}
                    >
                      <IconX size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {clip && (
          <details className="picture-duck">
            <summary>Voiceover ducking</summary>
            <div className="picture-duck-body">
              <p>Lower all unmuted music during speech. This edits the mix and checks signed permissions.</p>
              <div className="picture-duck-grid">
                {(['Start', 'End'] as const).map((text, i) => {
                  const change = i ? markOut : markIn
                  return (
                    <div className="picture-duck-row" key={text}>
                      <label>
                        <span>VO {text} (s)</span>
                        <input
                          className="sp-input"
                          type="number"
                          min="0"
                          step="0.001"
                          value={i ? end : start}
                          onChange={e => change(e.target.value)}
                        />
                      </label>
                      <button className={button} onClick={() => change(String(frame() / 48000))}>
                        Set {text.toLowerCase()} here
                      </button>
                    </div>
                  )
                })}
                <div className="picture-duck-row">
                  <label>
                    <span>Level (%)</span>
                    <input
                      className="sp-input"
                      type="number"
                      min="1"
                      max="99"
                      value={amount}
                      onChange={e => reduce(+e.target.value)}
                    />
                  </label>
                  <button
                    className={button + ' picture-apply'}
                    onClick={() => {
                      try {
                        if (!start || !end || +end > picture.frames / 48000) throw Error('Set both times inside the picture.')
                        const mix = duck(session, Math.round(+start * 48000), Math.round(+end * 48000), amount)
                        update(mix)
                        describe({ mix, message: 'Applied ' + amount + '% gain from ' + start + ' to ' + end + ' s.' })
                      } catch (error) { describe({ mix: session, message: (error as Error).message }) }
                    }}
                  >
                    Apply ducking
                  </button>
                </div>
              </div>
              {duckStatus?.mix === session && <p className="picture-duck-status" role="status">{duckStatus.message}</p>}
            </div>
          </details>
        )}

        <div className="picture-foot">
          <div className="picture-foot-row">
            <button className={button} onClick={() => exportCues(session, picture, project)}>
              <IconDownload size={14} />
              Export cue sheet
            </button>
          </div>
          <p className="picture-note">
            <IconInfo size={13} />
            <span>The video stays on this device unless you send it through Supervisor. Its sound is excluded from the mix.</span>
          </p>
        </div>
      </div>
    </div>
  )
}

export function Filmstrip({ picture, span, jump }: { picture: Picture; span: number; jump: (frame: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const sample = document.createElement('video')
    const output = canvas.current!
    const display = output.getContext('2d')
    const sheet = document.createElement('canvas')
    const count = 32
    sheet.width = count * 160
    sheet.height = 90
    const ctx = sheet.getContext('2d')
    if (!ctx || !display) return
    const redraw = () => {
      const cells = Math.min(count, Math.max(1, Math.round(output.clientWidth / 85)))
      output.width = cells * 160
      for (let i = 0; i < cells; i++) {
        const frame = Math.floor((i + 0.5) * count / cells)
        display.drawImage(sheet, frame * 160, 0, 160, 90, i * 160, 0, 160, 90)
      }
    }
    const observer = new ResizeObserver(redraw)
    observer.observe(output)
    sample.muted = true
    sample.playsInline = true
    let index = 0
    const seek = () => { sample.currentTime = sample.duration * (index + 0.5) / count }
    sample.onloadeddata = seek
    sample.onseeked = () => {
      const w = sample.videoWidth, h = sample.videoHeight
      const scale = Math.min(w / 160, h / 90)
      ctx.drawImage(sample, (w - 160 * scale) / 2, (h - 90 * scale) / 2, 160 * scale, 90 * scale, index * 160, 0, 160, 90)
      redraw()
      if (++index < count) seek()
      else unload(sample)
    }
    sample.src = picture.url
    return () => { observer.disconnect(); sample.onloadeddata = sample.onseeked = null; unload(sample) }
  }, [picture.url])
  return (
    <div className="ar-channel picture-track">
      <div className="picture-track-head">
        <strong>Video</strong>
        <span className="sp-mono">
          {picture.markers.length} {picture.markers.length === 1 ? 'marker' : 'markers'}
        </span>
      </div>
      <div
        className="picture-strip"
        onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId)
          jump(Math.round(span * e.nativeEvent.offsetX / e.currentTarget.clientWidth))
        }}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const rect = e.currentTarget.getBoundingClientRect()
          jump(Math.round(span * Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))))
        }}
      >
        <canvas ref={canvas} height="90" style={{ width: 100 * picture.frames / span + '%' }} />
        <div className="picture-strip-ruler" aria-hidden="true" />
        {picture.markers.map((m, i) => (
          <span
            key={m.kind + m.frame}
            data-kind={m.kind}
            style={{
              left: 100 * m.frame / span + '%',
              width: 100 * ((picture.markers[i + 1]?.frame ?? span) - m.frame) / span + '%',
            }}
          >
            {m.name}
          </span>
        ))}
      </div>
    </div>
  )
}
