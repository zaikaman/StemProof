import type { usePreview } from '@stemproof/ui/preview'
import { Mark } from '@stemproof/ui/site'
import session from '@stemproof/session-image'
import { instruments } from './chapters'

export function Gatefold() {
  return (
    <div className="gatefold" aria-hidden="true">
      {instruments.map((part, i) => (
        <div className="print" key={part}>
          <div
            className="photo"
            style={{ backgroundImage: 'url(' + session + ')', backgroundPositionX: i * 50 + '%' }}
          />
          <div className="price">
            <span>{part}</span>{i+2} XLM
          </div>
        </div>
      ))}
    </div>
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

export function Recorder({ music, active }: { music: ReturnType<typeof usePreview>; active: boolean }) {
  const keys = [
    { icon: '◀◀', name: 'Cue original', press: () => music.edition(15) },
    { icon: '▶▶', name: 'Cue short version', press: () => music.edition(6) },
    {
      icon: '■',
      name: 'Stop tape',
      press: () => {
        if (music.playing) void music.toggle(false)
        music.edition(music.duration, false)
      },
    },
    { icon: '▶', name: 'Start tape', press: () => void music.toggle(true) },
    {
      icon: 'Ⅱ',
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
              {key.icon}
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

export function Releases({ privateCopy }: { privateCopy: boolean }) {
  return (
    <div className="releases" data-private={privateCopy} aria-hidden="true">
      {['Production', 'Listening'].map((title, i) => (
        <div className="case-wrap" key={title}>
          <div className="jewel">
            <div className="compact">
              <div />
            </div>
            <div className="booklet" style={i ? { backgroundImage: 'url(' + session + ')' } : undefined}>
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
