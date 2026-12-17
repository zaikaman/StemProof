import { Mark } from '@stemproof/ui/site'
import type { usePreview } from '@stemproof/ui/preview'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import session from '@stemproof/session-image'
import { chapters, instruments, lastChapter } from './chapters'
import { Waveform } from './Objects'
import './mobile.css'

function Arrow() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <path d="M4 20 20 4M5 4h15v15" />
    </svg>
  )
}

function VinylSvg({
  code,
  sub,
  dimmed = false,
  selected = false,
  onClick,
}: {
  code: string
  sub?: string
  dimmed?: boolean
  selected?: boolean
  onClick?: () => void
}) {
  const inner = (
    <svg viewBox="0 0 200 200" className="m-disc-svg" aria-hidden="true">
      <circle
        cx="100"
        cy="100"
        r="97"
        fill="#101817"
        stroke={selected ? '#059669' : '#2a2e2d'}
        strokeWidth={selected ? 3.5 : 1.5}
      />
      {Array.from({length:38},(_,i)=><circle key={i} cx="100" cy="100" r={41+i*1.4} fill="none" stroke="#d6ddd9" strokeWidth=".35" opacity={i%7===0?.2:.085}/>)}
      <circle cx="100" cy="100" r="88" fill="none" stroke="#222a28" strokeWidth="1" />
      <circle cx="100" cy="100" r="78" fill="none" stroke="#1c2322" strokeWidth="1" />
      <circle cx="100" cy="100" r="68" fill="none" stroke="#242c2a" strokeWidth="1" />
      <circle cx="100" cy="100" r="58" fill="none" stroke="#1b2221" strokeWidth="1" />
      <circle cx="100" cy="100" r="48" fill="none" stroke="#262f2d" strokeWidth="1" />
      <path d="M36 42 A86 86 0 0 1 82 16 L90 58 A44 44 0 0 0 66 72 Z" fill="#ffffff" opacity="0.06" />
      <path d="M164 158 A86 86 0 0 1 118 184 L110 142 A44 44 0 0 0 134 128 Z" fill="#ffffff" opacity="0.05" />
      <circle cx="100" cy="100" r="36" fill="#efefeb" stroke="#c8c8c2" strokeWidth="1" />
      <circle cx="100" cy="100" r="31" fill="none" stroke="#101817" strokeWidth="0.6" opacity="0.35" />
      {sub ? (
        <>
          <text x="100" y="88" textAnchor="middle" fill="#101817" fontSize="11" fontWeight="700" letterSpacing="-0.4">
            StemProof
          </text>
          <text x="100" y="116" textAnchor="middle" fill="#101817" fontSize="13" fontWeight="700">
            {code}
          </text>
          <text x="100" y="126" textAnchor="middle" fill="#4b504e" fontSize="7.5" fontWeight="600">
            {sub}
          </text>
        </>
      ) : (
        <text x="100" y="115" textAnchor="middle" fill="#101817" fontSize="42" fontWeight="700">
          {code}
        </text>
      )}
      <circle cx="100" cy="100" r="4.5" fill="#101817" />
    </svg>
  )
  if (onClick) {
    return (
      <div
        className={`m-disc-btn${dimmed ? ' is-dimmed' : ''}${selected ? ' is-selected' : ''}`}
        onClick={onClick}
        aria-hidden="true"
      >
        {inner}
      </div>
    )
  }
  return <div className={`m-disc-wrap${dimmed ? ' is-dimmed' : ''}${selected ? ' is-selected' : ''}`}>{inner}</div>
}

function PayoutDiagram() {
  return (
    <svg viewBox="0 0 340 160" className="m-payout-svg" fill="none" aria-hidden="true">
      <rect x="108" y="10" width="124" height="36" rx="18" fill="#ffffff" stroke="#059669" strokeWidth="1.5" />
      <text x="170" y="32" textAnchor="middle" fill="#111110" fontSize="12" fontWeight="600">
        1 Stellar checkout
      </text>
      <path d="M170 46 V78 M56 78 H284 M56 78 V106 M170 78 V106 M284 78 V106" stroke="#059669" strokeWidth="1.5" />
      <circle cx="170" cy="78" r="3.5" fill="#059669" />
      {instruments.map((name, i) => {
        const cx = 56 + i * 114
        return (
          <g key={name}>
            <circle cx={cx} cy="106" r="3" fill="#059669" />
            <rect x={cx - 46} y="112" width="92" height="38" rx="10" fill="#ffffff" stroke="#d4d4ce" strokeWidth="1" />
            <text x={cx} y="128" textAnchor="middle" fill="#111110" fontSize="11.5" fontWeight="600">
              {name}
            </text>
            <text x={cx} y="142" textAnchor="middle" fill="#059669" fontSize="10.5" fontWeight="600">
              {i+2} XLM
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function ProofWaves() {
  return (
    <svg viewBox="0 0 360 124" className="m-proof-svg" fill="none" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => {
        const t = i / 13
        const y0 = 62 + (t - 0.5) * 26
        const c1 = 18 + t * 56
        const c2 = 106 - t * 56
        const opacity = 0.24 + 0.52 * Math.sin(t * Math.PI)
        return (
          <path
            key={i}
            d={`M0 ${y0} C90 ${c1}, 160 ${c2}, 250 ${c1 + 8} S330 ${c2 - 6}, 360 ${y0}`}
            stroke={i % 4 === 0 ? '#ccfbf1' : '#2dd4bf'}
            strokeWidth={i % 4 === 0 ? '1.3' : '0.9'}
            opacity={opacity}
          />
        )
      })}
    </svg>
  )
}

export function MobileLanding({
  music,
  brief,
  setBrief,
  showMismatch,
  setShowMismatch,
  privateCopy,
  setPrivateCopy,
  onOpenFaq,
  faqDialog,
}: {
  music: ReturnType<typeof usePreview>
  brief: string
  setBrief: (value: string) => void
  showMismatch: boolean
  setShowMismatch: (value: boolean) => void
  privateCopy: boolean
  setPrivateCopy: (value: boolean) => void
  onOpenFaq: () => void
  faqDialog: ReactNode
}) {
  const [chapter, setChapter] = useState(0)
  const [elapsed, setElapsed] = useState('00')
  const sectionRefs = useRef<(HTMLElement | null)[]>([])
  const ignoreObserverUntil = useRef(0)

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (performance.now() < ignoreObserverUntil.current) return
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.index)
            if (!Number.isNaN(idx)) setChapter(idx)
          }
        }
      },
      { rootMargin: '-42% 0px -42% 0px', threshold: 0 },
    )
    for (const el of sectionRefs.current) {
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!music.playing) {
      setElapsed(String(Math.floor(music.position())).padStart(2, '0'))
      return
    }
    const tick = () => setElapsed(String(Math.floor(music.position())).padStart(2, '0'))
    tick()
    const id = window.setInterval(tick, 250)
    return () => clearInterval(id)
  }, [music.playing, music.duration])

  const jump = (i: number) => {
    ignoreObserverUntil.current = performance.now() + 250
    setChapter(i)
    if (i === 0) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    sectionRefs.current[i]?.scrollIntoView({ behavior: 'instant', block: 'start' })
  }

  const keys = [
    { icon: '◀◀', name: 'Cue original', press: () => music.edition(15) },
    { icon: '▶▶', name: 'Cue short version', press: () => music.edition(6) },
    {
      icon: '■',
      name: 'Stop tape',
      press: () => {
        if (music.playing) void music.toggle(false)
        music.edition(music.duration, false)
        setElapsed('00')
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

  const isDarkChapter = chapter === 2 || chapter === 5 || chapter === 9

  return (
    <div className="m-landing" data-brief={brief}>
      <div className={`stage m-stage${isDarkChapter ? ' dark' : ''}`} data-chapter={String(chapter)}>
        <header className="m-bar">
          <button type="button" className="signature" onClick={() => jump(0)} aria-label="StemProof home">
            <Mark />
            <span>StemProof</span>
          </button>
          <div className="m-bar-links">
            <button type="button" className="m-text-btn" onClick={onOpenFaq}>
              FAQ
            </button>
            {import.meta.env.STEMPROOF_SITE ? (
              <>
                <a className="m-text-btn" aria-label="Publish a Stem" href="#publish">Publish</a>
                <a className="m-pill m-pill-ghost" aria-label="Open Licensing Studio" href="#studio">
                  Studio
                </a>
                <a className="m-pill m-pill-primary" aria-label="Try 60s offline demo" href="#listen">
                  60s demo
                </a>
              </>
            ) : (
              <a className="m-pill m-pill-primary" href="#verify">
                Open verifier <Arrow />
              </a>
            )}
          </div>
        </header>

        <main className="m-flow">
          <section
            className="m-band m-hero"
            data-index={0}
            ref={(el) => {
              sectionRefs.current[0] = el
            }}
          >
            <h1 className="m-mast">StemProof</h1>
            <div className="m-hero-discs" aria-hidden="true">
              <VinylSvg code="01" sub="48 kHz" />
            </div>
            <p className="promise m-promise">
              {import.meta.env.STEMPROOF_SITE ? (
                <>
                  Know exactly what you can deliver.
                  <br />
                  License music for ads. Verify the WAV offline.
                </>
              ) : (
                <>
                  Check a mix against your client’s brief.
                  <br />
                  Verify the license and payments offline.
                </>
              )}
            </p>

          </section>

          <section
            className="m-band parts"
            data-index={1}
            ref={(el) => {
              sectionRefs.current[1] = el
            }}
          >
            <div className="m-trio" aria-hidden="true">
              {instruments.map((name, i) => (
                <VinylSvg
                  key={name}
                  code={'0' + (i + 1)}
                  sub={name}
                  dimmed={music.solo !== -1 && music.solo !== i}
                  selected={music.solo === i}
                />
              ))}
            </div>
            <h2>Mix your stems</h2>
            <p>Trim each stem, adjust its level and choose when it comes into the mix.</p>
            <div className="m-parts-list">
              {instruments.map((name, i) => (
                <button
                  key={name}
                  type="button"
                  className="m-part"
                  aria-pressed={music.solo === i}
                  onClick={() => music.audition(i)}
                >
                  {name}
                  <span>{music.solo === i ? 'Full mix' : 'Solo'}</span>
                </button>
              ))}
            </div>
          </section>

          <section
            className="m-band m-band-dark musicians"
            data-index={2}
            ref={(el) => {
              sectionRefs.current[2] = el
            }}
          >
            <div className="m-triptych" aria-hidden="true">
              {instruments.map((part, i) => (
                <div className="m-panel" key={part}>
                  <div
                    className="m-panel-photo"
                    style={{ backgroundImage: `url(${session})`, backgroundPositionX: `${i * 50}%` }}
                  />
                  <div className="m-panel-price">
                    <span>{part}</span>{i+2} XLM
                  </div>
                </div>
              ))}
            </div>
            <h2>
              Their sound.
              <br />
              Their terms.
            </h2>
            <p>
              Each musician sets a price and decides which edits and uses to allow. Each signs once so you can license the mix in one checkout.
            </p>
          </section>

          <section
            className="m-band payment-story"
            data-index={3}
            ref={(el) => {
              sectionRefs.current[3] = el
            }}
          >
            <PayoutDiagram />
            <h2>
              One checkout.
              <br />
              Three payouts.
            </h2>
            <p>
              Each musician gets their agreed share in one Stellar testnet transaction. All three payments succeed
              together or none do. Funds have no cash value.
            </p>
            {import.meta.env.STEMPROOF_SITE && (
              <a className="m-cta" href="#listen">
                See example payments <Arrow />
              </a>
            )}
          </section>

          <section
            className="m-band recut"
            data-index={4}
            ref={(el) => {
              sectionRefs.current[4] = el
            }}
          >
            <div className="m-deck">
              <div className="m-deck-top" aria-hidden="true">
                <span className="m-deck-brand">
                  <Mark /> StemProof
                </span>
                <span className="m-deck-readout">
                  <b className="counter">{elapsed}</b> / {String(music.duration).padStart(2, '0')} s
                </span>
              </div>
              <div className="m-cut-wave" data-short={music.duration === 6} aria-hidden="true">
                <Waveform />
                <Waveform />
              </div>
              <div className="m-transport">
                {keys.map((key) => (
                  <button
                    key={key.name}
                    type="button"
                    title={key.name}
                    aria-label={key.name}
                    onClick={key.press}
                  >
                    {key.icon}
                  </button>
                ))}
              </div>
            </div>
            <h2>Shorter cuts</h2>
            <p>
              When the license allows it, the producer can cut a six-second ad and sign it with the paying wallet without buying the
              music again.
            </p>
            <div className="m-tabs">
              {[15, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={music.duration === n}
                  onClick={() => music.edition(n)}
                >
                  {n === 15 ? 'Play original' : 'Play recut'} · {n}s
                </button>
              ))}
            </div>
          </section>

          <section
            className="m-band m-band-dark imprint"
            data-index={5}
            ref={(el) => {
              sectionRefs.current[5] = el
            }}
          >
            <h2>Proof in the WAV</h2>
            <ProofWaves />
            <p>
              Your private WAV holds the stems, signed agreements and receipts. StemProof rebuilds the mix from those
              stems to check that the audio matches.
            </p>
          </section>

          <section
            className="m-band copies"
            data-index={6}
            ref={(el) => {
              sectionRefs.current[6] = el
            }}
          >
            <div className="m-sleeves" aria-hidden="true">
              <div className={`m-sleeve m-sleeve-prod${privateCopy ? ' is-active' : ''}`}>
                <strong>
                  Production
                  <br />
                  WAV
                </strong>
                <span>Stems + proof</span>
              </div>
              <div
                className={`m-sleeve m-sleeve-listen${!privateCopy ? ' is-active' : ''}`}
                style={{ backgroundImage: `url(${session})` }}
              >
                <strong>
                  Listening
                  <br />
                  WAV
                </strong>
                <span>Stereo mix only</span>
              </div>
            </div>
            <h2>Who gets the stems?</h2>
            <p aria-live="polite">
              {privateCopy
                ? 'Send the private production WAV to an authorized editor or reviewer when all three musicians allow you to share their stems.'
                : 'The listening WAV contains only the stereo mix. The stems and agreements stay private. Release it when all three musicians allow distribution.'}
            </p>
            <div className="m-tabs">
              <button type="button" aria-pressed={privateCopy} onClick={() => setPrivateCopy(true)}>
                Production
              </button>
              <button type="button" aria-pressed={!privateCopy} onClick={() => setPrivateCopy(false)}>
                Listening
              </button>
            </div>
          </section>

          <section
            className="m-band compare-demo"
            data-index={7}
            ref={(el) => {
              sectionRefs.current[7] = el
            }}
          >
            <div className="m-compare-discs" aria-hidden="true">
              {(['A', 'B'] as const).map((side) => (
                <VinylSvg
                  key={side}
                  code={side}
                  selected={brief === side}
                  dimmed={brief !== side}
                  onClick={() => setBrief(side)}
                />
              ))}
            </div>
            <h2>Check the license</h2>
            <p>
              Two masters can sound identical but have different licenses. Check each one against your client’s brief
              offline.
            </p>
            <div className="m-tabs">
              {['A', 'B'].map((s) => (
                <button key={s} type="button" aria-pressed={brief === s} onClick={() => setBrief(s)}>
                  Campaign {s}
                </button>
              ))}
            </div>
            <p className="m-note" aria-live="polite">
              In this example, Master {brief} matches Campaign {brief}.
            </p>
            <a className="m-cta" href="#verify">
              Check your WAV <Arrow />
            </a>
          </section>

          <section
            className="m-band report-story"
            data-index={8}
            ref={(el) => {
              sectionRefs.current[8] = el
            }}
          >
            <div className="m-reports">
              {['B', 'A'].map((side) => {
                const front = showMismatch ? side !== brief : side === brief
                return (
                  <div key={side} className="page-proof m-page-proof" data-front={front} hidden={!front}>
                    <div className="m-proof-head">
                      <Mark /> StemProof <small>Sample report</small>
                    </div>
                    <strong>Master {side}</strong>
                    <div className="m-proof-wave" aria-hidden="true">
                      <Waveform />
                    </div>
                    {['Audio', 'Signatures', 'Signers', 'Payments', 'Campaign ' + brief].map((label, i) => (
                      <div key={label} className="finding">
                        {label}
                        <b className={i === 4 && side !== brief ? 'is-fail' : ''}>
                          {i === 4 && side !== brief ? 'Mismatch' : 'Pass'}
                        </b>
                      </div>
                    ))}
                    <strong className={side === brief ? 'm-pass' : 'm-fail'}>
                      {side === brief ? 'Pass' : 'Fail'}
                    </strong>
                  </div>
                )
              })}
            </div>
            <h2>Export the review</h2>
            <p>
              Keep a record of every check, including missing evidence. Save the results as JSON or a private PDF when
              permitted.
            </p>
            <div className="m-tabs" role="group" aria-label="Sample reports">
              <button type="button" aria-pressed={!showMismatch} onClick={() => setShowMismatch(false)}>
                Pass
              </button>
              <button type="button" aria-pressed={showMismatch} onClick={() => setShowMismatch(true)}>
                Mismatch
              </button>
            </div>
            <p className="m-note" aria-live="polite">
              {showMismatch
                ? 'The payment is valid. The license covers another campaign.'
                : `Master ${brief} passes every check for Campaign ${brief}.`}
            </p>
          </section>

          <section
            className="m-band m-band-dark m-finale finale"
            data-index={9}
            ref={(el) => {
              sectionRefs.current[9] = el
            }}
          >
            <p className="m-finale-title">StemProof</p>
            <a className="m-cta m-cta-dark" href={import.meta.env.STEMPROOF_SITE ? '#studio' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Launch StemProof' : 'Verify a WAV'} <Arrow />
            </a>
          </section>
        </main>

        <div className="m-dock">
          <button
            type="button"
            className="m-step"
            onClick={() => jump((chapter + 1) % chapters.length)}
            aria-label={chapter === lastChapter ? 'Back to top' : 'Scroll to ' + chapters[chapter + 1]}
          >
            <svg
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              width="22"
              height="22"
              aria-hidden="true"
              className={chapter === lastChapter ? 'm-step-up' : undefined}
            >
              <path d="M16 4v24M7 18l9 10 9-10" />
            </svg>
          </button>
          {import.meta.env.STEMPROOF_SITE && chapter === 0 && (
            <a className="m-listen" href="#verify">Verify WAV</a>
          )}
          <button
            type="button"
            className="m-listen"
            onClick={() => void music.toggle()}
            aria-pressed={music.playing}
          >
            <span className="m-play-dot" aria-hidden="true" />
            {music.error ? 'Retry audio' : music.playing ? 'Pause' : music.solo >= 0 ? 'Resume' : 'Play mix'}
          </button>
        </div>
      </div>
      {faqDialog}
    </div>
  )
}
