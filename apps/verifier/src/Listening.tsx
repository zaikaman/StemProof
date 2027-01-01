import { DemoRecord, ReceiptSummary, DemoChecks } from './DemoChecks'
import './listening.css'
import { Scenarios } from './Scenarios'
import { useEffect, useRef, useState } from 'react'
import {
  AppShell,
  ActionDialog,
  Dialog,
  IconArrowLeft,
  IconArrowRight,
  IconDownload,
  IconFile,
  IconInfo,
  IconRefresh,
  IconSliders,
  IconX,
  navigation,
  PageSkeleton,
  reviewKit,
} from '@stemproof/ui'
import { downloads } from './exampleDownloads'
import {
  loadComparisonCore,
  loadScenarioExtras,
  type ComparisonCore,
  type ComparisonExtras,
} from '@stemproof/demo-fixtures'
import { download } from './campaign'
import { useSession } from './session'
import { usePlayer } from './Player'
import { ReportActions } from './ReportActions'
import { Payments } from './Payments'
import { Compare } from './Compare'
import {
  LiveTestnetCheckButton,
  LiveTestnetCheckPanel,
  useLiveTestnetCheck,
} from './LiveTestnetCheck'
import { disclaimer } from './report/model'

const stepLabels = ['1. Listen', '2. Compare', '3. Switch campaign']

async function readBriefLabel(file: File, fallback: string) {
  try {
    const data = JSON.parse(await file.text()) as { schema?: unknown; label?: unknown }
    if (
      typeof data?.label === 'string' &&
      data.label.trim() &&
      (data.schema === 'stemproof/brief/1' || data.schema === 'stemproof/brief/2')
    ) {
      return data.label.trim()
    }
  } catch {
    // Fall back only when the brief does not include a readable label.
  }
  return fallback
}

function briefFileName(label: string) {
  return (
    Array.from(label, (char) =>
      char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? ' ' : char,
    )
      .join('')
      .trim() + ' brief.json'
  )
}

export function Listening() {
  const session = useSession()
  const [files, set] = useState<ComparisonCore & Partial<ComparisonExtras>>()
  const [campaignNames, setCampaignNames] = useState<Record<'A' | 'B', string>>({
    A: 'Campaign A',
    B: 'Campaign B',
  })
  const extrasRef = useRef<Promise<ComparisonExtras> | null>(null)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [side, choose] = useState<'a' | 'b'>('a')
  const [step, next] = useState(0)
  const [paymentSlot, setPaymentSlot] = useState<'a' | 'b' | null>(null)
  const [failReportSlot, setFailReportSlot] = useState<'a' | 'b' | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const liveCheck = useLiveTestnetCheck()

  useEffect(() => {
    const controller = new AbortController()
    extrasRef.current = null
    fail('')
    void loadComparisonCore?.(controller.signal)
      .then(async (data) => {
        const [nameA, nameB] = await Promise.all([
          readBriefLabel(data.brief, 'Campaign A'),
          readBriefLabel(data.alternate, 'Campaign B'),
        ])
        if (controller.signal.aborted) return
        setCampaignNames({ A: nameA, B: nameB })
        set(data)
        session.replace({
          'wav-a': data['wav-a'],
          'wav-b': data['wav-b'],
          brief: data.brief,
          policy: data.policy,
          validators: data.validators,
        })
        if (loadScenarioExtras) {
          const extrasPromise = loadScenarioExtras(controller.signal).then((extras) => {
            if (!controller.signal.aborted) set((prev) => (prev ? { ...prev, ...extras } : prev))
            return extras
          })
          extrasPromise.catch(() => {})
          extrasRef.current = extrasPromise
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          fail('The example files could not be verified. Check your connection or open the full site.')
      })
    return () => controller.abort()
  }, [attempt])

  const { a, b } = session.reviews
  const left = a && 'result' in a ? a.result : undefined
  const right = b && 'result' in b ? b.result : undefined
  const current = side === 'a' ? left : right
  const player = usePlayer(step === 0 ? current : undefined, 'Master ' + side.toUpperCase())
  const problem =
    error || session.error || [a, b].map((s) => (s && 'error' in s ? s.error : '')).find(Boolean)
  const campaign = files && session.files.brief === files.alternate ? 'B' : 'A'
  const campaignName = campaignNames[campaign]
  const target = campaign === 'A' ? 'wav-a' : 'wav-b'
  const candidate = campaign === 'A' ? left : right
  const changed = !!files && session.files[target] !== files[target]

  function showStep(index: number) {
    if (changed && files && index !== 2) session.select(target, files[target])
    next(index)
  }

  function toggleSample() {
    if (!files) return
    const original = files[target]
    if (changed) return session.select(target, original)
    const audio = candidate?.audio
    if (!audio?.master.length) return
    // Flip only the least significant bit of the first PCM16 sample.
    const offset = audio.masterOffset
    const byte = new Uint8Array([(audio.master[0]! & 255) ^ 1])
    session.select(
      target,
      new File([original.slice(0, offset), byte, original.slice(offset + 1)], 'Changed ' + original.name, {
        type: original.type,
      }),
    )
  }
  const match = left?.report.overall === 'pass' ? 'A' : right?.report.overall === 'pass' ? 'B' : undefined
  const paymentReview = paymentSlot === 'a' ? left : paymentSlot === 'b' ? right : undefined
  const failReview = failReportSlot === 'a' ? left : failReportSlot === 'b' ? right : undefined

  const sameMix =
    left?.report.context.masterDigest &&
    left.report.context.masterDigest === right?.report.context.masterDigest
  const verdict = match
    ? 'Master ' + match + ' matches the brief for ' + campaignName + '.'
    : 'Neither file passed every check.'

  return (
    <AppShell
      className="viewer"
      homeHref="#home"
      groups={navigation('listen')}
      headerLeft={<span className="fc-topbar-title">Guided example</span>}
    >
      <main className="fc-frame demo">
        <section className="room">
          {problem ? (
            <div role="alert" className="sp-alert sp-alert-fail flex flex-wrap items-center gap-3 my-3">
              <span>{problem}</span>
              <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => retry(attempt + 1)}>
                Retry
              </button>
            </div>
          ) : !left || !right || !files ? (
            <PageSkeleton variant="listening" label="Checking both masters…" />
          ) : (
            <>
              <div className="demo-bar">
                <div className="demo-steps" role="group" aria-label="Example steps">
                  {stepLabels.map((label, index) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={step === index}
                      onClick={() => showStep(index)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <a className="demo-home" href="#home">
                  <IconArrowLeft size={14} /> Return home
                </a>
              </div>
              {step === 0 ? (
                <>
                  <div className="demo-stage">
                    <div className="demo-copy">
                      <h1>Which mix can you send?</h1>
                      <p>
                        Your client needs music for <strong>{campaignName}</strong>. Play both records,
                        then check which license covers the job.
                      </p>
                    </div>
                    <div className="demo-records">
                      {[left, right].map((review, i) => {
                        const slot = i ? 'b' : 'a'
                        const playing = side === slot && player.playing
                        return (
                          <button
                            key={slot}
                            type="button"
                            className="demo-track"
                            data-selected={side === slot}
                            data-playing={playing}
                            disabled={!review.audio}
                            onClick={() => {
                              choose(slot)
                              player.toggleMaster(review)
                            }}
                          >
                            <DemoRecord side={slot.toUpperCase()} />
                            <span className="demo-cue">
                              <svg
                                viewBox="0 0 16 16"
                                width="15"
                                height="15"
                                fill="currentColor"
                                aria-hidden="true"
                              >
                                <path d={playing ? 'M3 2h4v12H3zm6 0h4v12H9z' : 'M3 1.5 14 8 3 14.5Z'} />
                              </svg>
                              {playing ? 'Pause' : 'Play'} Master {slot.toUpperCase()}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  {player.controls}
                  <div className="demo-next">
                    <ReceiptSummary
                      review={side === 'a' ? left : right}
                      side={side.toUpperCase()}
                      open={() => setPaymentSlot(side)}
                    />
                    <button type="button" className="fc-btn fc-btn-primary" onClick={() => next(1)}>
                      Check both licenses
                      <IconArrowRight size={16} />
                    </button>
                  </div>
                  <div className="demo-files">
                    <span>Historical Testnet replay. Works offline without a wallet.</span>
                    <div className="demo-files-actions">
                      <LiveTestnetCheckButton live={liveCheck} />
                      <ActionDialog
                        label="Offline example files"
                        description="Private licensed WAVs and the private evidence backup contain original recordings and agreements. Keep them private. For your own mix, get a review kit from an independent source you trust."
                      >
                        {Object.entries(downloads).map(([group, files]) => (
                          <section key={group} className="example-downloads">
                            <h3>{group}</h3>
                            {files.map(([name, path]) => (
                              <a
                                key={path}
                                className="fc-btn fc-btn-secondary fc-btn-sm"
                                download
                                href={new URL('examples/' + path, document.baseURI).href}
                              >
                                {name}
                              </a>
                            ))}
                          </section>
                        ))}
                      </ActionDialog>
                    </div>
                  </div>
                  <LiveTestnetCheckPanel live={liveCheck} />
                </>
              ) : (
                <div className="demo-result">
                  <div className="demo-intro">
                    <h1>
                      {step === 2
                        ? 'What if the campaign changes?'
                        : sameMix
                          ? 'Same mix. Different licenses.'
                          : 'Which license matches?'}
                    </h1>
                    <p>
                      {step === 2
                        ? 'Switch campaigns. The payments stay valid, but the license you need changes.'
                        : 'Each purchase covers a different campaign. Only one license matches your client’s brief.'}
                    </p>
                  </div>
                  <div className="demo-verdict">
                    {step === 2 && (
                      <div className="fc-segmented" role="group" aria-label="Campaign brief">
                        {(['A', 'B'] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-pressed={campaign === c}
                            onClick={() => {
                              if (campaign !== c)
                                session.replace({
                                  ...session.files,
                                  [target]: files[target],
                                  brief: c === 'A' ? files.brief : files.alternate,
                                })
                            }}
                          >
                            {campaignNames[c]}
                          </button>
                        ))}
                      </div>
                    )}
                    <strong role="status">{match && 'Verified example · '}<span>{verdict}</span></strong>
                    {step === 2 && (
                      <OfflineReview
                        files={files}
                        campaign={campaign}
                        campaignName={campaignName}
                        changed={changed}
                      />
                    )}
                  </div>
                  <DemoChecks left={left} right={right} campaign={campaignName} open={setPaymentSlot} />
                </div>
              )}

              {step === 1 && (
                <div className="demo-next">
                  <button type="button" className="fc-btn fc-btn-secondary" onClick={() => next(0)}>
                    <IconArrowLeft size={14} />
                    Listen
                  </button>
                  <button type="button" className="fc-btn fc-btn-primary" onClick={() => next(2)}>
                    Try another campaign
                    <IconArrowRight size={14} />
                  </button>
                </div>
              )}

              {step === 2 && (
                <div className="flex flex-col gap-5 mt-5">
                  <div className="demo-lab-console">
                    <div className={'demo-tamper-row' + (changed ? ' is-altered' : '')}>
                      <div className="demo-tamper-info">
                        <span className="demo-scenario-icon">
                          <IconSliders size={15} />
                        </span>
                        <div className="demo-tamper-copy">
                          <strong>{changed ? 'Audio sample altered' : 'Test audio tamper detection'}</strong>
                          <p className="m-0 room-note">
                            {changed
                              ? 'One sample changed in a local copy of Master ' +
                                campaign +
                                '. The payment evidence is untouched.'
                              : 'Try changing a single audio sample. Will the file still pass?'}
                          </p>
                        </div>
                      </div>
                      {changed || (match === campaign && candidate?.audio?.master.length) ? (
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={toggleSample}
                        >
                          {changed && <IconRefresh size={13} />}
                          {changed ? 'Restore Master ' : 'Change one sample in Master '}
                          {campaign}
                        </button>
                      ) : null}
                    </div>

                    {!changed && match && (
                      campaign === 'A' ? (
                        <Scenarios
                          files={files}
                          order={left.report.context.orderDigest}
                          campaign={campaignNames.A}
                          loadExtras={extrasRef.current ? () => extrasRef.current! : undefined}
                        />
                      ) : (
                        <section className="demo-scenarios" aria-label="Delivery scenarios">
                          <div className="demo-scenarios-head">
                            <h3>Additional scenarios</h3>
                            <button
                              type="button"
                              className="demo-scenarios-reset"
                              onClick={() =>
                                session.replace({
                                  ...session.files,
                                  [target]: files[target],
                                  brief: files.brief,
                                })
                              }
                            >
                              Switch to {campaignNames.A}
                            </button>
                          </div>
                          <p className="demo-scenarios-note room-note">
                            Six-second cut, recipient mismatch, and stripped-evidence examples use Master A ({campaignNames.A}).
                          </p>
                        </section>
                      )
                    )}
                  </div>
                  <section className="study-report" key={campaign}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2>Reports for {campaignName}</h2>
                      <div className="flex flex-wrap items-center gap-2">
                        {([left, right] as const).map(
                          (review, i) =>
                            review.report.overall !== 'pass' && (
                              <button
                                key={i}
                                type="button"
                                className="fc-btn fc-btn-secondary fc-btn-sm"
                                onClick={() => setFailReportSlot(i ? 'b' : 'a')}
                              >
                                <IconFile size={13} />
                                Master {i ? 'B' : 'A'} · {review.report.overall} report
                              </button>
                            ),
                        )}
                      </div>
                    </div>
                    {match && (
                      <ReportActions
                        review={match === 'A' ? left : right}
                        slot={match === 'A' ? 'a' : 'b'}
                        run={session.run}
                        example
                      />
                    )}
                    <Compare a={left} b={right} />
                    <p className="room-note">{disclaimer}</p>
                  </section>

                  <div className="sp-section-pager">
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="fc-btn fc-btn-secondary" onClick={() => showStep(1)}>
                        <IconArrowLeft size={14} />
                        Compare checks
                      </button>
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary"
                        onClick={() => setGuideOpen(true)}
                      >
                        <IconInfo size={14} />
                        Checking your own mix
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a className="fc-btn fc-btn-secondary" href="#studio">
                        Open licensing studio
                      </a>
                      <a className="fc-btn fc-btn-primary" href="#verify">
                        Verify my own WAV
                        <IconArrowRight size={14} />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <Dialog.Root open={!!paymentReview} onOpenChange={(open) => !open && setPaymentSlot(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector inspector-wide">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Receipt for Master {paymentSlot?.toUpperCase()}</Dialog.Title>
                <Dialog.Description>
                  This is a saved receipt from Stellar’s test network. Our team used test funds and accounts
                  we control. No money moves during the demo.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                  aria-label="Close"
                >
                  <IconX size={15} />
                </button>
              </Dialog.Close>
            </div>
            <div className="mt-4">{paymentReview && <Payments review={paymentReview} example />}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={!!failReview} onOpenChange={(open) => !open && setFailReportSlot(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector inspector-wide">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>
                  Master {failReportSlot?.toUpperCase()} · {failReview?.report.overall} report
                </Dialog.Title>
                <Dialog.Description>
                  Download the non-matching report or copy its verification digest.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                  aria-label="Close"
                >
                  <IconX size={15} />
                </button>
              </Dialog.Close>
            </div>
            <div className="mt-4">
              {failReview && failReportSlot && (
                <ReportActions review={failReview} slot={failReportSlot} run={session.run} example />
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={guideOpen} onOpenChange={setGuideOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Checking your own mix</Dialog.Title>
                <Dialog.Description>
                  The producer supplies the WAV and backup. Get the brief from your client and a review kit from an
                  independent source.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                  aria-label="Close"
                >
                  <IconX size={15} />
                </button>
              </Dialog.Close>
            </div>
            <ol className="list-decimal pl-5 space-y-2 mt-4">
              <li>
                The producer supplies the private licensed WAV or the listening WAV and matching private evidence
                backup. Treat these files as claims to check.
              </li>
              <li>Get the approved campaign brief from your client, separately from the producer.</li>
              <li>
                Use a review kit from a trusted independent source. Check the Testnet contract and validator
                set.
              </li>
            </ol>
            <div className="sp-modal-footer">
              <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio">
                Open licensing studio
              </a>
              <a className="fc-btn fc-btn-primary fc-btn-sm" href="#verify">
                Verify my own WAV
              </a>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </AppShell>
  )
}

function OfflineReview({
  files,
  campaign,
  campaignName,
  changed,
}: {
  files: ComparisonCore
  campaign: 'A' | 'B'
  campaignName: string
  changed: boolean
}) {
  const fileName = briefFileName(campaignName)
  return (
    <ActionDialog
      icon={<IconDownload size={14} />}
      label={changed ? 'Download originals' : 'Review offline'}
      title={'Offline review for ' + campaignName}
      description="Recheck these past Stellar testnet purchases on your device."
    >
      <p className="room-note my-3">
        {changed &&
          'These downloads contain the unchanged originals. The one-sample edit stays in this tab. '}
        Both private licensed WAVs contain original recordings and agreements. Share only with the named recipient. Open the offline verifier and drop Master A.wav, Master B.wav, {fileName}, and review-kit.spteam together. Use the included review kit only for this demo.
      </p>
      <div className="example-downloads">
        {(['a', 'b'] as const).map((id) => (
          <button
            key={id}
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => download(files[`wav-${id}`], 'Master ' + id.toUpperCase() + '.wav')}
          >
            Master {id.toUpperCase()}.wav
          </button>
        ))}
        <button
          className="fc-btn fc-btn-secondary fc-btn-sm example-brief"
          onClick={() =>
            download(
              campaign === 'A' ? files.brief : files.alternate,
              fileName,
            )
          }
        >
          {fileName}
        </button>
        <button
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={() =>
            void Promise.all([files.policy.arrayBuffer(), files.validators.arrayBuffer()]).then(
              ([policy, validators]) =>
                download(
                  new Blob([reviewKit(new Uint8Array(policy), new Uint8Array(validators))]),
                  'review-kit.spteam',
                ),
            )
          }
        >
          Review kit
        </button>
        <a
          className="fc-btn fc-btn-secondary fc-btn-sm"
          href="./downloads/verifier.html"
          download="verifier.html"
        >
          Offline verifier
        </a>
      </div>
    </ActionDialog>
  )
}
