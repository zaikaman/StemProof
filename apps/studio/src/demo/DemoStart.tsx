import './demo.css'
import { homeHref } from '@stemproof/ui/site'
import { useEffect, useRef, useState } from 'react'
import {
  IconDownload,
  IconPause,
  IconPlay,
  Instrument,
  StudioHeading,
  StatusBadge,
  Wave,
  formatAudioTime,
} from '@stemproof/ui'
import { checkedFile, downloads, demoBase, epoch, parts } from './Fixtures'

export function DemoStart() {
  const [tracks, setTracks] = useState<Track[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const session = useRef(new AbortController())
  useEffect(() => {
    const controller = new AbortController()
    session.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => () => tracks.forEach(({ url }) => URL.revokeObjectURL(url)), [tracks])
  async function load(path?: string) {
    const { signal } = session.current
    setBusy(true)
    setMessage('')
    try {
      if (!path) {
        const files = await Promise.all(parts.map((p) => checkedFile(p.path, signal)))
        if (!signal.aborted)
          setTracks(files.map(({ file, pcm }) => ({ url: URL.createObjectURL(file), pcm })))
      } else {
        const { file } = await checkedFile(path, signal)
        if (signal.aborted) return
        const link = document.createElement('a')
        link.download = path.startsWith('receipts/')
          ? 'proof-' + path.split('/')[1] + '.json'
          : path.split('/').at(-1)!
        link.href = URL.createObjectURL(file)
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 10000)
      }
    } catch {
      if (!signal.aborted)
        setMessage('Could not verify this example. Reopen the complete demo build and try again.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <>
      <StudioHeading
        title="Historical testnet purchases"
        actions={
          <>
            <StatusBadge tone="neutral">Read-only</StatusBadge>
            {import.meta.env.STEMPROOF_SITE && (
              <a
                className="fc-btn fc-btn-primary"
                href={
                  document.querySelector('meta[name="stemproof-root"]') ? homeHref + '#listen' : '#listen'
                }
              >
                Try the guided comparison
              </a>
            )}
          </>
        }
      >
        <p>
          Both campaigns use the same mix. The team controls the payer, all three recipients and the editor.
        </p>
      </StudioHeading>
      <section className="fc-band demo-library" aria-busy={busy}>
        <div className="demo-date">
          <time dateTime="2026-12-15">15 December 2026</time>
          <code>{epoch}</code>
        </div>
        <div className="demo-parts">
          {tracks.length ? (
            tracks.map((track, i) => <Preview key={track.url} track={track} index={i} />)
          ) : (
            <div className="demo-load">
              <div className="demo-instruments" aria-hidden="true">
                {parts.map(({ path, slot }) => (
                  <Instrument key={path} index={slot!} />
                ))}
              </div>
              <strong>Preview the individual recordings</strong>
              <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => void load()}>
                <IconDownload /> Load recordings
              </button>
            </div>
          )}
        </div>
        <div className="demo-review">
          <div className="demo-guide">
            <h3>Compare the two masters</h3>
            <ol>
              <li>Save both masters, both briefs, the sample policy, validators and offline verifier.</li>
              <li>Confirm the checksums through a separate trusted channel before opening the verifier.</li>
              <li>
                Disconnect, open <code>verifier.html</code> and select both WAVs, the review files and Brief
                A. Switch to Brief B to compare.
              </li>
            </ol>
            <a
              className="fc-btn fc-btn-primary"
              href={new URL('downloads/verifier.html', demoBase).href}
              download="verifier.html"
            >
              <IconDownload /> Offline verifier
            </a>
            <div className="demo-tools">
              {[
                ['Offline editor', 'studio-offline.html'],
                ['Offline kit checksums', 'SHA256SUMS'],
                ['Example checksums', 'EXAMPLE-SHA256SUMS'],
              ].map(([label, name]) => (
                <a
                  key={name}
                  className="sp-link-btn"
                  href={new URL('downloads/' + name, demoBase).href}
                  download={name}
                >
                  {label}
                </a>
              ))}
            </div>
          </div>
          <div className="demo-files">
            {Object.entries(downloads).map(([group, files]) => (
              <div className="demo-row" key={group} role="group" aria-label={group}>
                <h4>{group}</h4>
                <div>
                  {files.map(([label, path]) => (
                    <button
                      key={path}
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      disabled={busy}
                      onClick={() => void load(path)}
                    >
                      <IconDownload size={14} /> {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <p>Each master includes its proof. The listening WAV needs the backup for A.</p>
          </div>
        </div>
        {message && (
          <p className="sp-alert sp-alert-fail mt-3" role="alert">
            {message}
          </p>
        )}
        <footer>
          These synthetic recordings and review files are for this testnet example only. For client work,
          get the brief from the client and verify the source of the project records independently.
        </footer>
      </section>
    </>
  )
}

type Track = { url: string; pcm?: Int16Array | undefined }

function Preview({ track, index }: { track: Track; index: number }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [native, setNative] = useState(!track.pcm)
  const part = parts[index]!
  const name = part.path
    .split('/')
    .at(-1)!
    .replace(/\.wav$/, '')

  function seek(seconds: number) {
    audio.current!.currentTime = Math.max(0, Math.min(duration, seconds))
    setPosition(audio.current!.currentTime)
  }

  return (
    <div className="demo-track">
      <div className="demo-name">
        <Instrument index={part.slot!} />
        <strong>{name}</strong>
        {!native && (
          <span>
            {formatAudioTime(position)} / {formatAudioTime(duration)}
          </span>
        )}
      </div>
      <audio
        ref={audio}
        src={track.url}
        controls={native}
        aria-label={name}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setNative(true)}
      />
      {!native && track.pcm && (
        <div className="demo-transport">
          <button
            className="fc-btn fc-btn-primary fc-btn-icon"
            aria-label={(playing ? 'Pause ' : 'Play ') + name}
            onClick={() => {
              const el = audio.current!
              if (el.paused) void el.play().catch(() => setNative(true))
              else el.pause()
            }}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </button>
          <div className="demo-wave">
            <Wave pcm={track.pcm} count={100} played={duration ? position / duration : 0} />
            <input
              type="range"
              aria-label={'Seek ' + name}
              min={0}
              max={duration}
              step={0.001}
              value={position}
              aria-valuetext={formatAudioTime(position)}
              onChange={(e) => seek(e.currentTarget.valueAsNumber)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') seek(position - 1)
                else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') seek(position + 1)
                else return
                e.preventDefault()
              }}
            />
          </div>
          <button
            className="demo-options"
            aria-label={'More audio controls for ' + name}
            onClick={() => setNative(true)}
          >
            <svg width="16" height="20" fill="currentColor" aria-hidden="true">
              {[5, 10, 15].map((cy) => (
                <circle key={cy} cx="8" cy={cy} r="1.5" />
              ))}
            </svg>
          </button>
        </div>
      )}
      {native && track.pcm && (
        <button className="sp-link-btn" onClick={() => setNative(false)}>
          Show waveform
        </button>
      )}
    </div>
  )
}
