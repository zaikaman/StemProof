import { Landscape, NorthstarLabel, Opening, PreviewTimeline } from './Opening'
import { Handoff, Session, type DeliveryMode } from './Session'
import { Mark } from '@stemproof/ui/site'
import { useEffect, useRef, useState } from 'react'
import { usePreview } from '@stemproof/ui/preview'
import { useMotion } from './motion'
import { pressRecordUrl } from '@stemproof/ui/record'
import './landing.css'
import './objects.css'

import { campaignResult, chapters, instruments, lastChapter, payouts, studioCopy } from './chapters'
import { ChapterArt } from './ChapterArt'
import { MobileLanding } from './MobileLanding'
import { Jackets, PayoutHub, Recorder, Releases, Report, Waveform } from './Objects'

export const COMPACT_QUERY = '(max-width: 759px), (max-height: 520px), (pointer: coarse)'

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
    'The authorized editor can reuse the purchase if all the grants cover the recut and each edit. Check the new edition against the client’s brief.',
  ],
  [
    'Can I send the original recordings to another editor?',
    'Check source handoff permission and the named recipient for every recording. A private licensed WAV and its private evidence backup both contain the original recordings.',
  ],
  [
    'Who is StemProof for?',
    'Musicians publish stems and set terms. Producers score a video, negotiate rights and pay contributors. Clients review versions by private link. Editors can verify the exact WAV against a campaign brief offline.',
  ],
  [
    'What recordings can I use?',
    'Audition marked previews in the Marketplace or bring your own recordings into Studio. Layer mono and stereo tracks, repeat clips and license up to 16 distinct recordings in one checkout. Repeating a licensed part adds no extra charge, but the grant must allow the edit.',
  ],
  [
    'Can I score a video in Studio?',
    'Load an MP4 or WebM up to two minutes long. Snap clips to scene markers, lower the music under dialogue and export a cue sheet. The signed WAV contains the score alone. Keep the video and cue sheet separately.',
  ],
  [
    'Who can hear a review link?',
    'Anyone with the private link can open it until it expires or you revoke it. Clients can compare versions, leave timed comments and download a decision receipt without creating an account. Share it only with the intended reviewers.',
  ],
  [
    'What if a musician’s terms block an edit?',
    'Swap the stem with Find compatible, change the edit or request permission for your campaign. The musician can sign a private offer for that buyer without changing their public terms.',
  ],
  [
    'Can I pay musicians with real money?',
    'No. Checkout currently runs on Stellar testnet. The XLM used for these payments has no cash value.',
  ],
  [
    'What happens if checkout is interrupted?',
    'Open Orders with the paying wallet. The studio checks the original payment before allowing another attempt. If it went through, you can collect the receipt without paying again.',
  ],
  [
    'What do I need to check a mix offline?',
    'Save the standalone verifier. Get the private licensed WAV from the producer, the approved brief from your client and an independently verified review kit. Open the verifier on your device to check the files without uploading them.',
  ],
  [
    'Can I check a listening WAV?',
    'Only with the matching private evidence backup (.stpf). It contains the original recordings and agreements, so keep it private. The same backup works if another app stripped the evidence from your WAV.',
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
            {index === 0 && <NorthstarLabel />}
            <svg className="stem-label" viewBox="0 0 240 240">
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
                  <g textAnchor="middle" fontWeight="660" letterSpacing="-1">
                    <text x="120" y="96" fontSize="41">{instruments[index]}</text>
                    <text x="120" y="172" fontSize="40">{payouts[index]} XLM</text>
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
      <div className="stage dark">
        <Landscape />
        <div className="chapter-art" aria-hidden="true">
          <ChapterArt chapter={chapter} />
        </div>
        <header className="land-bar">
          <button className="signature" onClick={() => jump(0)} aria-label="StemProof home">
            <Mark />
            StemProof
          </button>
          <nav className="land-nav" aria-label="Primary">
            <button className="how land-link" onClick={() => jump(1)}>
              How it works
            </button>
            {import.meta.env.STEMPROOF_SITE && (
              <>
                <a className="land-link" href="#listen?tutorial">Tutorials</a>
                <a className="land-link" href="#studio">Studio</a>
                <a className="land-link" href="#publish">Publish</a>
              </>
            )}
            <button className="land-link" onClick={onOpenFaq}>FAQ</button>
          </nav>
          <a className="open-tool land-cta" href="#verify">
            {import.meta.env.STEMPROOF_SITE ? 'Verify a WAV' : 'Open verifier'} <Arrow />
          </a>
        </header>

        <Opening active={chapter === 0} />
        <canvas className="traces" aria-hidden="true" />
        <div className="composition" aria-hidden="true">
          <div className="cast-shadow" />
          <PayoutHub />
          {instruments.map((name, i) => (
            <Vinyl
              key={name}
              index={i}
              faceUrl={faceUrl}
              action={() => {
                if (chapter === 7) setBrief(i === 0 ? 'A' : 'B')
                else if (chapter === 1) music.audition(i)
                else if (chapter === 0) void music.toggle()
              }}
              side={chapter >= 6 && chapter <= 8 ? ['A', 'B', ''][i]! : ''}
            />
          ))}
        </div>

        <Jackets />
        <Recorder music={music} active={chapter === 4} />
        <Releases delivery={delivery} />
        <Report brief={brief} showMismatch={showMismatch} />
        <section className="verse parts" inert={chapter !== 1}>
          <Session music={music} />
        </section>
        <section className="verse musicians" inert={chapter !== 2}>
          <h2>Three stems. Three signatures.</h2>
          <p>
            {import.meta.env.STEMPROOF_SITE ? <a href="#publish">Publish a stem</a> : 'Publish a stem'}{studioCopy.publish}
          </p>
        </section>
        <section className="verse payment-story right-copy" inert={chapter !== 3}>
          <h2>
            One checkout. <br />
            Three payouts.
          </h2>
          <p>{studioCopy.payment}</p>
          {import.meta.env.STEMPROOF_SITE && (
            <a className="open-tool" href="#listen">
              Trace the payouts <Arrow />
            </a>
          )}
        </section>
        <section className="verse recut" inert={chapter !== 4}>
          <h2>Now make it six.</h2>
          <p>{studioCopy.recut}</p>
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
            {studioCopy.verify}
          </p>
        </section>
        <section className="verse copies right-copy" inert={chapter !== 6}>
          <Handoff mode={delivery} onChange={setDelivery} />
        </section>
        <section className="verse compare-demo" inert={chapter !== 7}>
          <h2>Same music. New campaign.</h2>
          <p>{studioCopy.compare}</p>
          <div className="brief-choice">
            {['A', 'B'].map((s) => (
              <button key={s} aria-pressed={brief === s} onClick={() => setBrief(s)}>
                Campaign {s}
              </button>
            ))}
          </div>
          <p aria-live="polite">
            {campaignResult(brief)}
          </p>
          <a className="open-tool" href="#verify">
            Check your WAV <Arrow />
          </a>
        </section>
        <section className="verse report-story right-copy" inert={chapter !== 8}>
          <h2>Send the right WAV.</h2>
          <p>{studioCopy.report}</p>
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
          <h2>Your turn.</h2>
          <div>
            <a className="open-tool" href={import.meta.env.STEMPROOF_SITE ? '#studio' : '#verify'}>
              {import.meta.env.STEMPROOF_SITE ? 'Open Studio' : 'Verify a WAV'} <Arrow />
            </a>
          </div>
        </section>
        <div className="land-base">
          <button className="listen" onClick={() => void music.toggle()} aria-pressed={music.playing}>
            <span className="play-symbol" />
            <span>
              <strong>{music.solo < 0 ? 'Northstar' : instruments[music.solo]}</strong>
              {music.error ? 'Retry audio' : music.playing ? 'Pause' : music.solo >= 0 ? 'Resume' : 'Play mix'}
            </span>
            <span className="equalizer" aria-hidden="true">
              {Array.from({ length: 24 }, (_, i) => <i key={i} />)}
            </span>
          </button>
          {chapter === 0 && <PreviewTimeline music={music} />}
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
            {chapter === 0 ? 'Scroll through the mix' : chapter === lastChapter ? 'Back to top' : chapters[chapter + 1]}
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
        </div>
      </div>
    </div>
  )
}

export function Landing() {
  const [topic, setTopic] = useState<number>()
  const faq = useRef<HTMLDialogElement>(null)
  const [brief, setBrief] = useState('A')
  const [showMismatch, setShowMismatch] = useState(false)
  const [delivery, setDelivery] = useState<DeliveryMode>('review')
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
                  The alpine views, studio and Northstar cover are AI-generated illustrations. We synthesized the drums, bass and keys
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
    delivery,
    setDelivery,
    onOpenFaq: () => faq.current?.showModal(),
  }

  return (
    <>
      {compact ? <MobileLanding {...props} /> : <DesktopLanding {...props} />}
      {faqDialog}
    </>
  )
}
