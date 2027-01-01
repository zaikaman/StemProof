import { Opening } from './Opening'
import { Handoff, Session, type DeliveryMode } from './Session'
import { Mark } from '@stemproof/ui/site'
import type { usePreview } from '@stemproof/ui/preview'
import { useEffect, useRef, useState } from 'react'
import cover from './assets/northstar.webp'
import { campaignResult, chapters, instruments, lastChapter, studioCopy } from './chapters'
import { Jackets, PayoutHub, ReviewSlip, TransportIcon, Waveform, type TransportGlyph } from './Objects'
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
  disc,
  sub,
  dimmed = false,
  selected = false,
  onClick,
}: {
  disc?: number
  code: string
  sub?: string
  dimmed?: boolean
  selected?: boolean
  onClick?: () => void
}) {
  const inner = (
    <svg viewBox="0 0 200 200" data-disc={disc} className="m-disc-svg" aria-hidden="true">
      <circle
        cx="100"
        cy="100"
        r="97"
        fill="#101817"
        stroke={selected ? '#059669' : '#2a2e2d'}
        strokeWidth={selected ? 3.5 : 1.5}
      />
      <circle cx="100" cy="100" r="88" fill="none" stroke="#222a28" strokeWidth="1" />
      <circle cx="100" cy="100" r="78" fill="none" stroke="#1c2322" strokeWidth="1" />
      <circle cx="100" cy="100" r="68" fill="none" stroke="#242c2a" strokeWidth="1" />
      <circle cx="100" cy="100" r="58" fill="none" stroke="#1b2221" strokeWidth="1" />
      <circle cx="100" cy="100" r="48" fill="none" stroke="#262f2d" strokeWidth="1" />
      <path d="M36 42 A86 86 0 0 1 82 16 L90 58 A44 44 0 0 0 66 72 Z" fill="#ffffff" opacity="0.06" />
      <path d="M164 158 A86 86 0 0 1 118 184 L110 142 A44 44 0 0 0 134 128 Z" fill="#ffffff" opacity="0.05" />
      <circle cx="100" cy="100" r="36" fill="var(--press-color, #efefeb)" stroke="#c8c8c2" strokeWidth="1" />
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
  delivery,
  setDelivery,
  onOpenFaq,
}: {
  music: ReturnType<typeof usePreview>
  brief: string
  setBrief: (value: string) => void
  showMismatch: boolean
  setShowMismatch: (value: boolean) => void
  delivery: DeliveryMode
  setDelivery: (value: DeliveryMode) => void
  onOpenFaq: () => void
}) {
  const [chapter, setChapter] = useState(0)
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
    if (chapter !== 1 && music.solo !== -1) music.mix(-1)
    if (chapter !== 4 && music.duration !== 15) music.edition(15, false)
  }, [chapter])

  const jump = (i: number) => {
    ignoreObserverUntil.current = performance.now() + 250
    setChapter(i)
    if (i === 0) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    sectionRefs.current[i]?.scrollIntoView({ behavior: 'instant', block: 'start' })
  }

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

  const isDarkChapter = chapter === 0 || chapter === 2 || chapter === 3 || chapter === 5 || chapter === 9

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
                <a className="m-text-btn" href="#listen?tutorial">Tutorials</a>
                <a className="m-text-btn" href="#studio">Studio</a>
                <a className="m-pill m-pill-primary" href="#verify">Verify a WAV</a>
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
            <Opening active music={music} />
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
                  disc={i}
                  sub={name}
                  dimmed={music.solo !== -1 && music.solo !== i}
                  selected={music.solo === i}
                />
              ))}
            </div>
            <Session music={music} />
          </section>

          <section
            className="m-band m-band-dark musicians"
            data-index={2}
            ref={(el) => {
              sectionRefs.current[2] = el
            }}
          >
            <Jackets />
            <h2>Three stems. Three signatures.</h2>
            <p>
              {import.meta.env.STEMPROOF_SITE ? <a href="#publish">Publish a stem</a> : 'Publish a stem'}{studioCopy.publish}
            </p>
          </section>

          <section
            className="m-band m-band-dark payment-story"
            data-index={3}
            ref={(el) => {
              sectionRefs.current[3] = el
            }}
          >
            <PayoutHub compact />
            <h2>
              One checkout.
              <br />
              Three payouts.
            </h2>
            <p>{studioCopy.payment}</p>
            {import.meta.env.STEMPROOF_SITE && (
              <a className="m-cta" href="#listen">
                Trace the payouts <Arrow />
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
                  {music.duration === 6 ? 'Recut' : 'Original'} · {music.duration} s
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
                    <TransportIcon glyph={key.glyph} />
                  </button>
                ))}
              </div>
            </div>
            <h2>Now make it six.</h2>
            <p>{studioCopy.recut}</p>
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
              {studioCopy.verify}
            </p>
          </section>

          <section
            className="m-band copies"
            data-index={6}
            ref={(el) => {
              sectionRefs.current[6] = el
            }}
          >
            <div className="m-sleeves" data-review={delivery === 'review'} aria-hidden="true">
              {delivery === 'review' && <ReviewSlip />}
              <div className={`m-sleeve m-sleeve-prod${delivery === 'production' ? ' is-active' : ''}`}>
                <strong>
                  Production
                  <br />
                  WAV
                </strong>
                <span>Stems + proof</span>
              </div>
              <div
                className={`m-sleeve m-sleeve-listen${delivery === 'listening' ? ' is-active' : ''}`}
                style={{ backgroundImage: `url(${cover})` }}
              >
                <strong>
                  Listening
                  <br />
                  WAV
                </strong>
                <span>Stereo mix only</span>
              </div>
            </div>
            <Handoff mode={delivery} onChange={setDelivery} />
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
            <h2>Same music. New campaign.</h2>
            <p>{studioCopy.compare}</p>
            <div className="m-tabs">
              {['A', 'B'].map((s) => (
                <button key={s} type="button" aria-pressed={brief === s} onClick={() => setBrief(s)}>
                  Campaign {s}
                </button>
              ))}
            </div>
            <p className="m-note" aria-live="polite">
              {campaignResult(brief)}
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
            <h2>Send the right WAV.</h2>
            <p>{studioCopy.report}</p>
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
            <p className="m-finale-title">Your turn.</p>
            <a className="m-cta m-cta-dark" href={import.meta.env.STEMPROOF_SITE ? '#studio' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Open Studio' : 'Verify a WAV'} <Arrow />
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
          {chapter === 0 && <span className="m-now">Northstar · 15 s</span>}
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
    </div>
  )
}
