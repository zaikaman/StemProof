import { Mark } from '@stemproof/ui/site'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePreview } from '@stemproof/ui/preview'
import { useMotion } from './motion'
import { pressRecordUrl } from '@stemproof/ui/record'
import './landing.css'
import './objects.css'

import { chapters, instruments, lastChapter } from './chapters'
import { ChapterArt } from './ChapterArt'
import { MobileLanding } from './MobileLanding'
import { Gatefold, Recorder, Releases, Report, Waveform } from './Objects'

const COMPACT_QUERY = '(max-width: 759px), (pointer: coarse)'

function useCompactLanding() {
  const [compact, setCompact] = useState(() => matchMedia(COMPACT_QUERY).matches)
  useEffect(() => {
    const mql = matchMedia(COMPACT_QUERY)
    const update = () => setCompact(mql.matches)
    mql.addEventListener('change', update)
    return () => mql.removeEventListener('change', update)
  }, [])
  return compact
}
const questions = [
  [
    'Can I use this music for another campaign?',
    'Check the new brief against the signed grants. A payment for one campaign does not cover another. Ask the producer for a new agreement when the campaign changes.',
  ],
  [
    'Can I create a shorter version without paying again?',
    'The authorized editor can reuse the purchase if all three grants cover the recut and each edit. Check the new edition against the client’s brief.',
  ],
  [
    'Can I send the original recordings to another editor?',
    'Check source handoff permission and the named recipient for every recording. A private WAV and its recovery backup both contain the original recordings.',
  ],
  [
    'Who is StemProof for?',
    'StemProof helps music studios check which recordings, edits and source files a client’s license covers. Verify contributor approvals, payments and the exact music, even offline.',
  ],
  [
    'What recordings can I use?',
    'Pick drums, bass and keys from the catalog. To publish your own WAV, preview the first 30 seconds converted to 48 kHz mono PCM16.',
  ],
  [
    'Can I pay musicians with real money?',
    'No. Checkout currently runs on Stellar testnet. The XLM used for these payments has no cash value.',
  ],
  [
    'What happens if checkout is interrupted?',
    'Reopen the order in the same browser. The studio checks the original payment before allowing another attempt. If it went through, you can collect the receipt without paying again.',
  ],
  [
    'What do I need to check a mix offline?',
    'Save the standalone verifier. Get the private StemProof WAV from the producer, the approved brief from your client and an independently verified review kit. Open the verifier on your device to check the files without uploading them.',
  ],
  [
    'Can I check a listening copy?',
    'Only with the matching .stpf backup. It contains the original recordings and agreements, so keep it private. The same backup works if another app stripped the evidence from your WAV.',
  ],
  [
    'What does a pass mean?',
    'StemProof reproduced the mix from the stems, verified the signatures and payments using your review files, and matched the signed terms to your brief. A pass cannot establish copyright ownership, clearance of undisclosed samples or distributor acceptance.',
  ],
  [
    'Which report should I share?',
    'A private PDF includes the agreements. Save it only for an authorized recipient when the terms allow sharing. The JSON report lists the findings without the agreement text.',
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

function Vinyl({
  index,
  side,
  faceUrl,
  action,
}: {
  index: number
  side: string
  faceUrl: string
  action: () => void
}) {
  return (
    <div className="pressing" data-disc={index}>
      <div className="lp" onClick={action}>
        <div className="face">
          {faceUrl && <img className="record-face" src={faceUrl} alt="" decoding="async" draggable={false} />}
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

function DesktopLanding({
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
  const root = useRef<HTMLDivElement>(null)
  const [chapter, setChapter] = useState(0)
  const [faceUrl, setFaceUrl] = useState('')
  const { jump } = useMotion(root, setChapter, music)
  useEffect(() => {
    const id = requestAnimationFrame(() => setFaceUrl(pressRecordUrl(768)))
    return () => cancelAnimationFrame(id)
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
        <div className="stage-dark" aria-hidden="true" />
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
            <button onClick={onOpenFaq}>FAQ</button>
            {import.meta.env.STEMPROOF_SITE ? (
              <>
                <a className="open-tool studio-link" href="#studio">
                  Studio
                </a>
                <a className="open-tool studio-link" href="#publish">
                  Publish
                </a>
                <a className="open-tool studio-link" href="#verify">
                  Verify
                </a>
                <a className="open-tool" href="#listen">
                  Try 60s offline demo <Arrow />
                </a>
              </>
            ) : (
              <a className="open-tool" href="#verify">
                Open verifier <Arrow />
              </a>
            )}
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
              faceUrl={faceUrl}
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
        <Report brief={brief} showMismatch={showMismatch} />
        <section className="verse parts" inert={chapter !== 1}>
          <h2>Mix your stems</h2>
          <p>Trim each stem, adjust its level and choose when it comes into the mix.</p>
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
            Each musician sets a price and decides which edits and uses to allow. Each signs once so you can
            license the mix in one checkout.
          </p>
        </section>
        <section className="verse payment-story right-copy" inert={chapter !== 3}>
          <h2>
            One checkout. <br />
            Three payouts.
          </h2>
          <p>
            Each musician gets their agreed share in one Stellar testnet transaction. All three payments
            succeed together or none do. Funds have no cash value.
          </p>
          {import.meta.env.STEMPROOF_SITE && (
            <a className="open-tool" href="#listen">
              See example payments <Arrow />
            </a>
          )}
        </section>
        <section className="verse recut" inert={chapter !== 4}>
          <h2>Shorter cuts</h2>
          <p>
            When the license allows it, the producer can cut a six-second ad and sign it with the paying
            wallet without buying the music again.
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
            Your private WAV holds the stems, signed agreements and receipts. StemProof rebuilds the mix from
            those stems to check that the audio matches.
          </p>
        </section>
        <section className="verse copies right-copy" inert={chapter !== 6}>
          <h2>
            Who gets <br />
            the stems?
          </h2>
          <p aria-live="polite">
            {privateCopy
              ? 'Send the private production WAV to an authorized editor or reviewer when all three musicians allow you to share their stems.'
              : 'The listening WAV contains only the stereo mix. The stems and agreements stay private. Release it when all three musicians allow distribution.'}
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
            Check the <br />
            license
          </h2>
          <p>
            Two masters can sound identical but have different licenses. Check each one against your client’s
            brief offline.
          </p>
          <div className="brief-choice">
            {['A', 'B'].map((s) => (
              <button key={s} aria-pressed={brief === s} onClick={() => setBrief(s)}>
                Campaign {s}
              </button>
            ))}
          </div>
          <p aria-live="polite">
            In this example, Master {brief} matches Campaign {brief}.
          </p>
          <a className="open-tool" href="#verify">
            Check your WAV <Arrow />
          </a>
        </section>
        <section className="verse report-story right-copy" inert={chapter !== 8}>
          <h2>
            Export the <br />
            review
          </h2>
          <p>
            Keep a record of every check, including missing evidence. Save the results as JSON or a private
            PDF when permitted.
          </p>
          <div className="brief-choice" role="group" aria-label="Sample reports">
            <button aria-pressed={!showMismatch} onClick={() => setShowMismatch(false)}>
              Pass
            </button>
            <button aria-pressed={showMismatch} onClick={() => setShowMismatch(true)}>
              Mismatch
            </button>
          </div>
          <p aria-live="polite">
            {showMismatch
              ? 'The payment is valid. The license covers another campaign.'
              : `Master ${brief} passes every check for Campaign ${brief}.`}
          </p>
        </section>
        <section className="verse finale" inert={chapter !== 9}>
          <h2>StemProof</h2>
          <div>
            <a className="open-tool" href={import.meta.env.STEMPROOF_SITE ? '#studio' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Open Licensing Studio' : 'Verify a WAV'} <Arrow />
            </a>
          </div>
        </section>
        <div className="land-base">
          <p className="promise">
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
      {faqDialog}
    </div>
  )
}

export function Landing() {
  const [topic, setTopic] = useState<number>()
  const faq = useRef<HTMLDialogElement>(null)
  const [brief, setBrief] = useState('A')
  const [showMismatch, setShowMismatch] = useState(false)
  const [privateCopy, setPrivateCopy] = useState(true)
  const compact = useCompactLanding()
  const music = usePreview()

  const faqDialog = (
    <dialog
      ref={faq}
      onClose={() => setTopic(undefined)}
      className="faq"
      aria-labelledby="faq-title"
      onClick={(e) => {
        if (e.target === faq.current) faq.current.close()
      }}
    >
      <div>
        <button className="close-faq" aria-label="Close FAQ" onClick={() => faq.current?.close()}>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
        <h2 id="faq-title">FAQ</h2>
        {topic === undefined ? (
          [...questions.map(([q]) => q), 'Credits'].map((q, i) => (
            <button
              key={q}
              className="faq-question"
              onClick={() => {
                setTopic(i)
                requestAnimationFrame(() =>
                  faq.current?.querySelector<HTMLButtonElement>('.faq-back')?.focus(),
                )
              }}
            >
              {q}
            </button>
          ))
        ) : (
          <>
            <button
              className="faq-back"
              onClick={() => {
                setTopic(undefined)
                requestAnimationFrame(() =>
                  faq.current?.querySelectorAll<HTMLButtonElement>('.faq-question')[topic]?.focus(),
                )
              }}
            >
              All questions
            </button>
            <h3>{questions[topic]?.[0] ?? 'Credits'}</h3>
            <p>
              {questions[topic]?.[1] ?? (
                <>
                  The session photos are AI-generated illustrations. We synthesized the drums, bass and keys
                  for StemProof. The prices, campaigns and reports on this page are examples. Open the
                  verifier to check your own files.
                </>
              )}
            </p>
          </>
        )}
      </div>
    </dialog>
  )

  const props = {
    music,
    brief,
    setBrief,
    showMismatch,
    setShowMismatch,
    privateCopy,
    setPrivateCopy,
    onOpenFaq: () => faq.current?.showModal(),
    faqDialog,
  }

  return compact ? <MobileLanding {...props} /> : <DesktopLanding {...props} />
}
