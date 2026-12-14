import { useEffect, useRef, useState } from 'react'
import { usePreview } from './audio'
import { useMotion } from './motion'
import { pressRecord } from './vinyl'
import license from './assets/LICENSE?raw'
import './landing.css'

const instruments = ['Drums', 'Bass', 'Keys']
const chapters = ['Intro', 'Stems', 'Proof', 'Campaigns']
const questions = [
  [
    'What can I check?',
    'StemProof reconstructs the mix from the included recordings, checks the signatures and permissions against your campaign brief, and compares the payment evidence with the agreed amounts.',
  ],
  [
    'What files do I need?',
    'Choose a StemProof WAV, your campaign brief, a trusted signer policy and its validator file. Obtain the brief and trust files separately from the music. If the evidence was stripped from the WAV, add its matching .stpf backup.',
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

function Mark() {
  return (
    <svg
      viewBox="0 0 44 40"
      width="44"
      height="40"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.5"
    >
      <g transform="rotate(-32 22 20)">
        {[11, 20, 29].map((y) => (
          <ellipse key={y} cx="22" cy={y} rx="16" ry="6.1" />
        ))}
      </g>
    </svg>
  )
}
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
  return (
    <div className="landing" ref={root} data-brief={brief}>
      <div className="stage">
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
            <a className="open-tool" href="#verify">
              Open verifier <Arrow />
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
                if (chapter === 3) setBrief(i === 0 ? 'A' : 'B')
                else if (chapter === 1) music.audition(i)
                else if (chapter === 0) jump(1)
              }}
              side={chapter === 3 ? ['A', 'B', ''][i]! : '0' + (i + 1)}
            />
          ))}
        </div>
        <canvas className="traces" aria-hidden="true" />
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
        <section className="verse imprint" inert={chapter !== 2}>
          <h2>Proof in the WAV</h2>
          <p>
            The mix carries the original recordings, signed terms and payment receipts. A client can check all
            three offline.
          </p>
        </section>
        <section className="verse compare-demo" inert={chapter !== 3}>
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
        <div className="land-base">
          <p className="promise">
            Verify music rights and payments
            <br />
            directly from a WAV file.
          </p>
          <div className="track-nav" inert={chapter === 0}>
            {chapters.map((name, i) => (
              <button
                key={name}
                aria-label={name}
                aria-current={i === chapter ? 'step' : undefined}
                onClick={() => jump(i)}
              >
                <span />
              </button>
            ))}
          </div>
          <button
            className="step"
            onClick={() => jump((chapter + 1) % 4)}
            aria-label={chapter === 3 ? 'Back to top' : 'Scroll to ' + chapters[chapter + 1]}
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
            <summary>Credits &amp; type</summary>
            <p>
              The demo uses three sounds synthesized for StemProof. Its campaign switch illustrates the review
              process. Open the verifier to check actual files.
            </p>
            <pre>{license}</pre>
          </details>
        </div>
      </dialog>
    </div>
  )
}
