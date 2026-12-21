import { Mark } from '@stemproof/ui/site'
import type { usePreview } from '@stemproof/ui/preview'
import { useEffect, useRef, useState } from 'react'
import { Waveform } from './Objects'
import sky from './assets/sky.webp'
import room from './assets/room.webp'
import dawn from './assets/dawn.webp'
import './opening.css'

type Preview = ReturnType<typeof usePreview>

export function Landscape() {
  return (
    <div className="landscape" aria-hidden="true">
      <div className="vista">
        <img src={sky} alt="" fetchPriority="high" />
        <img src={dawn} alt="" className="sunrise" />
      </div>
      <div className="control-room">
        <img src={room} className="window-wall" alt="" />
        <img src={room} className="mixing-desk" alt="" />
      </div>
      <div className="shade" />
    </div>
  )
}

export function NorthstarLabel() {
  return (
    <svg className="north-label" viewBox="0 0 240 240" aria-hidden="true">
      <circle cx="120" cy="120" r="112" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="120" cy="120" r="88" fill="none" stroke="currentColor" />
      <path id="north-rim" d="M120 120m-96 0a96 96 0 1 1 192 0a96 96 0 1 1 -192 0" fill="none" />
      <text fontSize="12" letterSpacing="2">
        <textPath href="#north-rim" textLength="600">STEMPROOF RECORDINGS • DRUMS / BASS / KEYS • STEREO • 48 kHz • NORTHSTAR • </textPath>
      </text>
      <text x="120" y="93" textAnchor="middle" fontWeight="720" letterSpacing="-1.5" fontSize="32">Northstar</text>
      <path d="M120 37l3 11 10 3-10 3-3 11-3-11-10-3 10-3Z" />
      <g transform="translate(98 143)"><Mark /></g>
      <text x="49" y="126" fontSize="15">15 s</text>
      <text x="153" y="126" fontSize="15">33 ⅓</text>
      <circle cx="120" cy="120" r="10" fill="#111" stroke="#fff" strokeWidth="2" />
    </svg>
  )
}

export function Opening({ active, music }: { active: boolean; music?: Preview }) {
  return (
    <div className="opening" inert={!active}>
      <div className="opening-copy">
        <h1>
          {import.meta.env.STEMPROOF_SITE ? (
            <>From first stem<br />to signed WAV</>
          ) : (
            <>Which WAV<br />fits the brief?</>
          )}
          {import.meta.env.STEMPROOF_SITE && <span>.</span>}
        </h1>
        <p className="promise">
          {import.meta.env.STEMPROOF_SITE
            ? 'Northstar needs 15 seconds of music for a spring ad. Mix the track, license every stem and deliver a WAV your client can verify offline.'
            : 'Check the mix, the musicians’ signatures and their payments against your client’s campaign brief. It all runs offline.'}
        </p>
        <div className="opening-actions">
          <a className="open-tool m-cta" href={import.meta.env.STEMPROOF_SITE ? '#marketplace' : '#verify'}>
            {import.meta.env.STEMPROOF_SITE ? 'Browse stems' : 'Open verifier'}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 12h17m-7-7 7 7-7 7" />
            </svg>
          </a>
          {import.meta.env.STEMPROOF_SITE && (
            <a className="demo-link" href="#listen">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M10 8v8l6-4z" fill="currentColor" strokeLinejoin="round" />
              </svg>
              Compare two masters
            </a>
          )}
        </div>
      </div>
      {music && (
        <button
          className="album"
          aria-label={music.playing ? 'Pause Northstar' : 'Play Northstar'}
          aria-pressed={music.playing}
          onClick={() => void music.toggle()}
        >
          <span className="lp-label"><NorthstarLabel /></span>
        </button>
      )}
    </div>
  )
}

export function PreviewTimeline({ music }: { music: Preview }) {
  const [time, setTime] = useState(0)
  const current = useRef(music)
  current.current = music
  useEffect(() => {
    const update = () => setTime(current.current.position())
    update()
    if (!music.playing) return
    const timer = window.setInterval(update, 100)
    return () => clearInterval(timer)
  }, [music.playing, music.duration])
  return (
    <div className="preview-timeline">
      <span className="preview-wave">
        <Waveform />
        <span style={{ clipPath: 'inset(0 ' + (100 - time / music.duration * 100) + '% 0 0)' }}>
          <Waveform />
        </span>
        <input
          type="range" min={0} max={music.duration} step={0.1} value={time}
          aria-label="Northstar playback position"
          aria-valuetext={Math.floor(time) + ' of ' + music.duration + ' seconds'}
          onChange={(event) => {
            const seconds = event.currentTarget.valueAsNumber
            music.seek(seconds)
            setTime(seconds)
          }}
        />
      </span>
      <span className="preview-time">0:{String(Math.floor(time)).padStart(2, '0')} / 0:{String(music.duration).padStart(2, '0')}</span>
    </div>
  )
}
