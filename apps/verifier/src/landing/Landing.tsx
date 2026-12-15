import { Mark } from '@stemproof/ui/site'
import { useEffect, useRef, useState } from 'react'
import { usePreview } from '@stemproof/ui/preview'
import { useMotion } from './motion'
import { pressRecord } from '@stemproof/ui/record'
import './landing.css'

import { chapters, instruments, lastChapter } from './chapters'
import { ChapterArt } from './ChapterArt'
import { Gatefold, Recorder, Releases, Report, Waveform } from './Objects'
import './objects.css'
const questions = [
  [
    'What can I make with StemProof?',
    'Short ads with three distinct recordings of drums, bass and keys. Each must be a mono 48 kHz, 16-bit PCM WAV up to 30 seconds. Editors can cut six-second versions if permitted. Projects are local, handoffs use private files and testnet payments have no cash value.',
  ],
  [
    'What can I check?',
    'StemProof reconstructs the mix from the included recordings, checks the signatures and permissions against your campaign brief, and compares the payment evidence with the agreed amounts.',
  ],
  [
    'What files do I need?',
    'Get a private StemProof WAV from the producer, an approved brief from the client and a review kit or both review files directly from an independent reviewer. If the evidence was stripped from the WAV, add its matching .stpf backup.',
  ],
  [
    'What happens if checkout is interrupted?',
    'Reopen the order in the same browser. The studio checks the original payment before allowing another attempt. If it succeeded, collection of the receipt can resume.',
  ],
  [
    'Can I use it offline?',
    'Yes. Open the standalone verifier on your device. Files stay in memory in this window. You can play the recordings and save the review as a PDF or JSON without connecting to a server.',
  ],
  [
    'What does a pass mean?',
    'The signed agreements, mix and payments match the supplied brief and trust policy. The checks cannot establish copyright ownership, undisclosed sample clearance or distributor acceptance.',
  ],
]

function Arrow() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <path d="M4 20 20 4M5 4h15v15" />
    </svg>
  )
}

function Vinyl({ index, side, action }: { index: number; side: string; action: () => void }) {
  return (
    <div className="pressing">
      <div className="lp" onClick={action}>
        <div className="face">
          <canvas width="1536" height="1536" />
          <div className="shine" />
          <div className="occlusion" />
          <div className="lp-label">
            <svg viewBox="0 0 240 240">
              <defs>
                <path id={'rim' + index} d="M120,120 m-101,0 a101,101 0 1,1 202,0 a101,101 0 1,1 -202,0" />
              </defs>
              <circle cx="120" cy="120" r="111" fill="none" stroke="currentColor" />
              <circle cx="120" cy="120" r="87" fill="none" stroke="currentColor" />
              <text fontSize="10" letterSpacing="2.2">
                <textPath href={'#rim' + index} textLength="630">
                  STEMPROOF RECORDINGS • STEREO • 33 ⅓ RPM • {instruments[index]?.toUpperCase()} • STEMPROOF
                  RECORDINGS • STEREO •{' '}
                </textPath>
              </text>
              {side.length === 1 ? (
                <text x="120" y="182" textAnchor="middle" fontSize="173" fontWeight="680">
                  {side}
                </text>
              ) : (
                <>
                  <text
                    x="120"
                    y="82"
                    fontWeight="800"
                    fontSize="26"
                    letterSpacing="-1.6"
                    textAnchor="middle"
                  >
                    StemProof
                  </text>
                  <text x="59" y="130" fontSize="24" fontWeight="700" textAnchor="middle">
                    {side}
                  </text>
                  <text x="180" y="126" fontSize="13" fontWeight="700" textAnchor="middle">
                    48 kHz
                  </text>
                  <g transform="translate(98 143)">
                    <Mark />
                  </g>
                </>
              )}
              <circle cx="120" cy="120" r="10" fill="#111" stroke="#eee" strokeWidth="2" />
              <circle cx="120" cy="120" r="12" stroke="#888" fill="none" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  )
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null)
  const faq = useRef<HTMLDialogElement>(null)
  const [chapter, setChapter] = useState(0)
  const [brief, setBrief] = useState('A')
  const [privateCopy, setPrivateCopy] = useState(true)
  const music = usePreview()
  const { jump } = useMotion(root, setChapter, music)
  useEffect(() => {
    const face = pressRecord()
    root.current
      ?.querySelectorAll<HTMLCanvasElement>('.lp canvas')
      .forEach((c) => c.getContext('2d')!.drawImage(face, 0, 0))
  }, [])
  useEffect(() => {
    if (chapter !== 1 && music.solo !== -1) music.mix(-1)
  }, [chapter, music.solo])
  useEffect(() => {
    if (chapter !== 4 && music.duration !== 15) music.edition(15, false)
  }, [chapter, music.duration])
  return (
    <div className="landing" ref={root} data-brief={brief}>
      <div className="stage">
        <div className="mix-grid" aria-hidden="true">
          <Waveform />
        </div>
        <div className="chapter-art" aria-hidden="true">
          <ChapterArt chapter={chapter} />
        </div>
        <div className="land-bar">
          <button className="signature" onClick={() => jump(0)} aria-label="StemProof home">
            <Mark />
            StemProof
          </button>
          <div className="land-links">
            <button className="how" onClick={() => jump(1)}>
              How it works
            </button>
            <button onClick={() => faq.current?.showModal()}>FAQ</button>
            <a className="open-tool" href={import.meta.env.STEMPROOF_SITE ? '#app' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Open app' : 'Open verifier'} <Arrow />
            </a>
          </div>
        </div>

        <h1 className="mast">
          <span>StemProof</span>
        </h1>
        <div className="composition" aria-hidden="true">
          <div className="cast-shadow" />
          {instruments.map((name, i) => (
            <Vinyl
              key={name}
              index={i}
              action={() => {
                if (chapter === 7) setBrief(i === 0 ? 'A' : 'B')
                else if (chapter === 1) music.audition(i)
                else if (chapter === 0) jump(1)
              }}
              side={chapter === 7 ? ['A', 'B', ''][i]! : '0' + (i + 1)}
            />
          ))}
        </div>
        <canvas className="traces" aria-hidden="true" />
        <Gatefold />
        <Recorder music={music} active={chapter === 4} />
        <Releases privateCopy={privateCopy} />
        <Report brief={brief} />
        <section className="verse parts" inert={chapter !== 1}>
          <h2>Inside the mix</h2>
          <p>
            Solo a recording to hear what each musician contributed. Each part has its own signed agreement.
          </p>
          {instruments.map((name, i) => (
            <button
              key={name}
              className="part"
              aria-pressed={music.solo === i}
              onClick={() => music.audition(i)}
            >
              {name}
              <span>{music.solo === i ? 'Full mix' : 'Solo'}</span>
            </button>
          ))}
        </section>
        <section className="verse musicians" inert={chapter !== 2}>
          <h2>
            Their sound. <br />
            Their terms.
          </h2>
          <p>
            Each musician sets a price and decides whether you can recut the track or share their recording.
            All three sign the same order.
          </p>
        </section>
        <section className="verse payment-story right-copy" inert={chapter !== 3}>
          <h2>
            Pay the trio <br />
            in one take.
          </h2>
          <p>
            Each musician asked for 2 XLM. One Stellar transaction covers all 6 XLM, plus the network fee. All
            three get paid together, or none do.
          </p>
          {import.meta.env.STEMPROOF_SITE && (
            <a className="open-tool" href="#examples">
              View the orders <Arrow />
            </a>
          )}
        </section>
        <section className="verse recut" inert={chapter !== 4}>
          <h2>
            Can we get <br />a shorter cut?
          </h2>
          <p>
            Hear the first three bars as a six-second ad. If the terms allow it, the authorized editor can
            sign the recut offline without paying twice.
          </p>
          <div className="cut-wave" data-short={music.duration === 6} aria-hidden="true">
            <Waveform />
            <Waveform />
            <i />
          </div>
          <div className="brief-choice">
            {[15, 6].map((n) => (
              <button key={n} aria-pressed={music.duration === n} onClick={() => music.edition(n)}>
                {n === 15 ? 'Play original' : 'Play recut'} · {n}s
              </button>
            ))}
          </div>
        </section>
        <section className="verse imprint" inert={chapter !== 5}>
          <h2>Proof in the WAV</h2>
          <p>
            The WAV plays in a regular player. Open it in StemProof to hear the stems and check signed terms,
            edits and receipts.
          </p>
        </section>
        <section className="verse copies right-copy" inert={chapter !== 6}>
          <h2>
            Who gets <br />
            the stems?
          </h2>
          <p aria-live="polite">
            {privateCopy
              ? 'The private WAV carries stems and proof. All three musicians must allow source sharing. A matching .stpf backup can restore stripped evidence.'
              : 'The listening WAV sounds identical. It contains only the finished mix, for release when all three musicians allow distribution.'}
          </p>
          <div className="brief-choice">
            <button aria-pressed={privateCopy} onClick={() => setPrivateCopy(true)}>
              Production
            </button>
            <button aria-pressed={!privateCopy} onClick={() => setPrivateCopy(false)}>
              Listening
            </button>
          </div>
        </section>
        <section className="verse compare-demo" inert={chapter !== 7}>
          <h2>
            Which master <br />
            can you use?
          </h2>
          <p>
            These mixes sound identical, but each was licensed for a different campaign. Try switching the
            brief.
          </p>
          <div className="brief-choice">
            {['A', 'B'].map((s) => (
              <button key={s} aria-pressed={brief === s} onClick={() => setBrief(s)}>
                Campaign {s}
              </button>
            ))}
          </div>
          <p aria-live="polite">Master {brief} matches this brief.</p>
          <a className="open-tool" href="#verify">
            Check your WAV <Arrow />
          </a>
        </section>
        <section className="verse report-story right-copy" inert={chapter !== 8}>
          <h2>
            Keep the <br />
            report.
          </h2>
          <p>
            Check the brief and trusted signers offline. Save the findings as PDF or JSON, including
            mismatches and open questions.
          </p>
          <div className="brief-choice">
            {['A', 'B'].map((s) => (
              <button key={s} aria-pressed={brief === s} onClick={() => setBrief(s)}>
                Brief {s}
              </button>
            ))}
          </div>
          <p aria-live="polite">
            Master {brief} passes. Master {brief === 'A' ? 'B' : 'A'} has the wrong campaign.
          </p>
        </section>
        <section className="verse finale" inert={chapter !== 9}>
          <h2>StemProof</h2>
          <div>
            <a className="open-tool" href={import.meta.env.STEMPROOF_SITE ? '#app' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Open app' : 'Verify a WAV'} <Arrow />
            </a>
          </div>
        </section>
        <div className="land-base">
          <p className="promise">
            {import.meta.env.STEMPROOF_SITE ? (
              <>
                Mix three recordings. Agree on pay.
                <br />
                Deliver a WAV with proof of licensing.
              </>
            ) : (
              <>
                Check a StemProof WAV against
                <br />
                your brief and independent review files.
              </>
            )}
          </p>
          <div role="navigation" aria-label="Chapters" className="track-nav" inert={chapter === 0}>
            {chapters.map((name, i) => (
              <button
                key={name}
                aria-label={name}
                data-title={name}
                aria-current={i === chapter ? 'step' : undefined}
                onClick={() => jump(i)}
              >
                <span />
              </button>
            ))}
          </div>
          <button
            className="step"
            onClick={() => jump((chapter + 1) % chapters.length)}
            aria-label={chapter === lastChapter ? 'Back to top' : 'Scroll to ' + chapters[chapter + 1]}
          >
            <svg
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              width="32"
              height="32"
              aria-hidden="true"
            >
              <path d="M16 3v25M6 18l10 10 10-10" />
            </svg>
          </button>
          <button className="listen" onClick={() => void music.toggle()} aria-pressed={music.playing}>
            <span className="play-symbol" />
            {music.error ? 'Retry audio' : music.playing ? 'Pause' : music.solo >= 0 ? 'Resume' : 'Play mix'}
            <span className="equalizer" aria-hidden="true">
              {Array.from({ length: 24 }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          </button>
        </div>
      </div>
      <dialog
        ref={faq}
        className="faq"
        aria-labelledby="faq-title"
        onClick={(e) => {
          if (e.target === faq.current) faq.current.close()
        }}
      >
        <div>
          <button className="close-faq" aria-label="Close FAQ" onClick={() => faq.current?.close()}>
            ×
          </button>
          <h2 id="faq-title">FAQ</h2>
          {questions.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
          <details>
            <summary>Credits</summary>
            <p>
              The session photos are illustrations generated with AI. The demo uses three sounds synthesized
              for StemProof. The recut and WAV editions preview the planned editor and export tools. The
              campaign switch illustrates the review process. Open the verifier to check actual files.
            </p>
          </details>
        </div>
      </dialog>
    </div>
  )
}
