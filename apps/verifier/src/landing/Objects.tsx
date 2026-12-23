import type { usePreview } from '@stemproof/ui/preview'
import { Mark } from '@stemproof/ui/site'
import cover from './assets/northstar.webp'
import type { DeliveryMode } from './Session'
import { instruments, payouts, total } from './chapters'

export function Jackets() {
  return (
    <div className="pressings" aria-hidden="true">
      {instruments.map((name, i) => (
        <div className="press-jacket" data-disc={i} key={name}>
          <svg viewBox="0 0 300 300" fill="none" stroke="currentColor">
            <text x="16" y="53" fontSize="48" fontWeight="660" letterSpacing="-2.5" fill="currentColor" stroke="none">{name}</text>
            <g transform="translate(245 17) scale(.9)"><Mark /></g>
            {Array.from({ length: 22 }, (_, n) => {
              if (i === 0) return <ellipse key={n} cx="150" cy={127 + n * 2.65} rx={124 - n * 3.7} ry="52" strokeWidth="2.6" transform="rotate(-13 150 157)" />
              if (i === 1) return <path key={n} d={`M-5 ${150 - n * 2.8} C90 ${-20 + n * 9} 200 ${305 - n * 9} 305 ${205 - n * 3}`} strokeWidth="3.2" />
              return <path key={n} d={`M${21 + n * 12.25} ${110 - 28 * Math.sin(n * 0.41)}v95`} strokeWidth={n % 7 === 1 || n % 7 === 4 ? 3 : 10} />
            })}
            <path d="M18 246H282" strokeWidth="1.6" />
            <g fontSize="23" fontWeight="560" fill="currentColor" stroke="none">
              <text x="17" y="281">Northstar</text>
              <text x="282" y="281" textAnchor="end">{payouts[i]} test XLM</text>
            </g>
          </svg>
        </div>
      ))}
    </div>
  )
}

export function PayoutHub({ compact = false }: { compact?: boolean }) {
  return (
    <svg className="payout-hub" viewBox={compact ? '-300 -332 600 580' : '-300 -300 600 600'} aria-hidden="true">
      <g fill="none" stroke="currentColor">
        <circle r="200" opacity=".5" />
        <circle r="215" strokeDasharray="1 6" strokeWidth="8" opacity=".6" />
        {[-120, 0, 120].map((angle, index) => (
          <g transform={`rotate(${angle})`} key={angle} data-disc={index} stroke="var(--press-color)">
            <path d="M0 -69V-115" strokeWidth="2" />
            <path className="pulse" d="M0 -69V-115" strokeWidth="5" strokeLinecap="round" strokeDasharray="6 40" />
          </g>
        ))}
      </g>
      <circle r="70" fill="#071412" stroke="#7cc2a8" />
      <circle r="64" fill="#0f211e" stroke="#688478" />
      <g fill="#effff9" textAnchor="middle">
        <text y="9" fontWeight="620" fontSize="66">{total}</text>
        <text y="40" fontWeight="500" fontSize="22">test XLM</text>
      </g>
      {compact && instruments.map((name, index) => (
        <g key={name} data-disc={index} textAnchor="middle" transform={`rotate(${120 * (index - 1)}) translate(0 -200) rotate(${120 * (1 - index)})`}>
          <circle r="105" fill="#0c1010" stroke="#60857c" />
          {Array.from({ length: 13 }, (_, i) => (
            <circle key={i} r={67 + i * 2.8} fill="none" stroke="#30423e" />
          ))}
          <circle r="63" fill="var(--press-color)" />
          <circle r="5" fill="#111" />
          <g fontSize="27" fontWeight="640" fill="#041716">
            <text y="-10">{name}</text>
            <text y="35">{payouts[index]} XLM</text>
          </g>
        </g>
      ))}
    </svg>
  )
}

function Reel() {
  return (
    <div className="spool" aria-hidden="true">
      <div className="wheel">
        {[0, 120, 240].map((n) => (
          <i key={n} style={{ transform: 'rotate(' + n + 'deg)' }} />
        ))}
        <b />
        <span>StemProof</span>
      </div>
      <div className="axle" />
    </div>
  )
}

export type TransportGlyph = 'rewind' | 'forward' | 'stop' | 'play' | 'pause'

export function TransportIcon({ glyph }: { glyph: TransportGlyph }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
      {glyph === 'rewind' && <path d="M8 3.5 2.5 8 8 12.5v-9ZM14 3.5 8.5 8 14 12.5v-9Z" />}
      {glyph === 'forward' && <path d="M2 3.5 7.5 8 2 12.5v-9ZM8 3.5 13.5 8 8 12.5v-9Z" />}
      {glyph === 'stop' && <rect x="4" y="4" width="8" height="8" rx="1" />}
      {glyph === 'play' && <path d="M4.5 3.2 13 8 4.5 12.8V3.2Z" />}
      {glyph === 'pause' && (
        <>
          <rect x="4" y="3.5" width="2.8" height="9" rx=".6" />
          <rect x="9.2" y="3.5" width="2.8" height="9" rx=".6" />
        </>
      )}
    </svg>
  )
}

export function Recorder({ music, active }: { music: ReturnType<typeof usePreview>; active: boolean }) {
  const keys: { glyph: TransportGlyph; name: string; press: () => void }[] = [
    { glyph: 'rewind', name: 'Cue original', press: () => music.edition(15) },
    { glyph: 'forward', name: 'Cue short version', press: () => music.edition(6) },
    {
      glyph: 'stop',
      name: 'Stop tape',
      press: () => {
        if (music.playing) void music.toggle(false)
        music.edition(music.duration, false)
      },
    },
    { glyph: 'play', name: 'Start tape', press: () => void music.toggle(true) },
    {
      glyph: 'pause',
      name: 'Hold tape',
      press: () => {
        if (music.playing) void music.toggle(false)
      },
    },
  ]
  return (
    <div className="recorder" inert={!active}>
      <div className="chassis">
        <div className="machine-brand" aria-hidden="true">
          <Mark /> StemProof
        </div>
        <Reel />
        <Reel />
        <div className="head-block" aria-hidden="true">
          <i />
          <span>
            <b className="counter">00</b> / {String(music.duration).padStart(2, '0')} s
          </span>
          <i />
        </div>
        <div className="controls" aria-hidden="true">
          <div className="dial" />
          {[0, 1].map((n) => (
            <div className="vu" key={n}>
              <i />
              VU
            </div>
          ))}
          <div className="dial" />
        </div>
        <div className="transport-keys">
          {keys.map((key) => (
            <button key={key.name} type="button" title={key.name} aria-label={key.name} onClick={key.press}>
              <TransportIcon glyph={key.glyph} />
            </button>
          ))}
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="screw" />
        ))}
      </div>
    </div>
  )
}

export function ReviewSlip() {
  return (
    <div className="review-slip">
      <img src={cover} alt="" />
      <div>
        <span>Private review</span>
        <strong>Northstar</strong>
        <span>Spring · 15 s</span>
      </div>
      <Waveform />
    </div>
  )
}

export function Releases({ delivery }: { delivery: DeliveryMode }) {
  return (
    <div className="releases" data-private={delivery === 'production'} data-review={delivery === 'review'} aria-hidden="true">
      {delivery === 'review' && <ReviewSlip />}
      {['Production', 'Listening'].map((title, i) => (
        <div className="case-wrap" key={title}>
          <div className="jewel">
            <div className="compact">
              <div />
            </div>
            <div className="booklet" style={i ? { backgroundImage: 'linear-gradient(140deg, #071117d9, transparent 80%), url(' + cover + ')' } : undefined}>
              <div className="case-title">
                {title}
                <br />
                WAV
              </div>
              {!i && (
                <svg viewBox="0 0 300 300">
                  {Array.from({ length: 18 }, (_, j) => (
                    <ellipse
                      key={j}
                      cx="150"
                      cy="150"
                      rx="144"
                      ry="66"
                      transform={'rotate(' + j * 10 + ' 150 150)'}
                    />
                  ))}
                </svg>
              )}
              <div className="case-brand">
                <Mark /> StemProof
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

// Absolute peaks for each 100 ms of fixtures/audio/mix.wav, normalized to 40 units.
const peaks = [
  37, 20, 14, 10, 8, 28, 15, 14, 8, 5, 31, 21, 15, 10, 7, 34, 19, 17, 11, 8, 34, 21, 15, 11, 7, 29, 15, 13, 9,
  6, 38, 21, 14, 11, 7, 34, 21, 15, 10, 8, 35, 21, 16, 12, 8, 30, 16, 15, 9, 7, 34, 22, 15, 10, 8, 36, 21, 15,
  10, 8, 40, 18, 14, 10, 8, 29, 15, 14, 10, 6, 31, 25, 15, 9, 7, 33, 21, 15, 11, 8, 37, 20, 15, 10, 8, 28, 15,
  14, 8, 5, 31, 21, 15, 10, 7, 33, 20, 16, 11, 8, 34, 21, 16, 11, 7, 29, 15, 13, 9, 6, 38, 21, 14, 11, 7, 32,
  21, 15, 10, 8, 40, 18, 14, 10, 8, 28, 15, 13, 10, 6, 31, 25, 14, 9, 7, 33, 20, 16, 11, 8, 37, 20, 14, 10, 8,
  34, 17, 11, 8, 5,
]
const path = peaks.map((h, i) => 'M' + (2 * i + 1) + ' ' + (22 - h / 2) + 'v' + h).join('')

export function Waveform() {
  return (
    <svg viewBox="0 0 300 44" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function Report({ brief, showMismatch }: { brief: string; showMismatch: boolean }) {
  return (
    <div className="papers" aria-hidden="true">
      {['B', 'A'].map((side) => (
        <div key={side} className="page-proof" data-front={showMismatch ? side !== brief : side === brief}>
          <div className="proof-head">
            <Mark /> StemProof <small>Sample report</small>
          </div>
          <strong>Master {side}</strong>
          <Waveform />
          {['Audio', 'Signatures', 'Signers', 'Payments', 'Campaign ' + brief].map((label, i) => (
            <div key={label} className="finding">
              {label}
              <b>{i === 4 && side !== brief ? 'Mismatch' : 'Pass'}</b>
            </div>
          ))}
          <strong>{side === brief ? 'Pass' : 'Fail'}</strong>
        </div>
      ))}
    </div>
  )
}
