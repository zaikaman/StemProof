import { ActionDialog } from '@stemproof/ui'
import { Scenarios } from './Scenarios'
import { useEffect, useRef, useState } from 'react'
import {
  AppShell,
  StudioHeading,
  Dialog,
  IconArrowLeft,
  IconArrowRight,
  IconFile,
  IconInfo,
  IconShieldCheck,
  IconX,
  navigation,
  PageSkeleton,
  SleevePrint,
} from '@stemproof/ui'
import { downloads } from './exampleDownloads'
import {
  loadComparisonCore,
  loadScenarioExtras,
  type ComparisonCore,
  type ComparisonExtras,
} from '@stemproof/demo-fixtures'
import { download, saveExample } from './campaign'
import { useSession } from './session'
import { usePlayer } from './Player'
import { ReportActions } from './ReportActions'
import { StatusWord } from './Findings'
import { Payments } from './Payments'
import { Compare } from './Compare'
import { disclaimer } from './report/model'

const stepTitles = ['Can you hear a difference?', 'Which license matches?', 'Change the campaign']
const stepLabels = ['1. Listen', '2. Compare', '3. Switch campaign']

export function Listening() {
  const session = useSession()
  const [files, set] = useState<ComparisonCore & Partial<ComparisonExtras>>()
  const extrasRef = useRef<Promise<ComparisonExtras> | null>(null)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [side, choose] = useState<'a' | 'b'>('a')
  const [step, next] = useState(0)
  const [paymentSlot, setPaymentSlot] = useState<'a' | 'b' | null>(null)
  const [failReportSlot, setFailReportSlot] = useState<'a' | 'b' | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    extrasRef.current = null
    fail('')
    void loadComparisonCore?.(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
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
  const player = usePlayer(step === 0 ? current : undefined)
  const problem =
    error || session.error || [a, b].map((s) => (s && 'error' in s ? s.error : '')).find(Boolean)
  const campaign = files && session.files.brief === files.alternate ? 'B' : 'A'
  const target = campaign === 'A' ? 'wav-a' : 'wav-b'
  const candidate = campaign === 'A' ? left : right
  const changed = files && session.files[target] !== files[target]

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

  const renderCheckTable = () => {
    if (!left || !right) return null
    return (
      <div className="overflow-x-auto">
        <table className="sp-table">
          <thead>
            <tr>
              <th>Campaign {campaign}</th>
              <th>Master A</th>
              <th>Master B</th>
            </tr>
          </thead>
          <tbody>
            {(['audio', 'signatures', 'settlement', 'scope'] as const).map((k, i) => (
              <tr key={k}>
                <td>{['Audio', 'Signatures', 'Payments', 'Campaign & rights'][i]}</td>
                {[left, right].map((x, j) => {
                  const checks = x.report.findings.filter((f) => f.check === k)
                  return (
                    <td key={j}>
                      <StatusWord
                        status={
                          checks.some((f) => f.status === 'fail')
                            ? 'fail'
                            : checks.length && checks.every((f) => f.status === 'pass')
                              ? 'pass'
                              : 'unknown'
                        }
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <AppShell
      className="viewer"
      homeHref="#home"
      groups={navigation('listen')}
      headerLeft={<span className="fc-topbar-title">Guided example</span>}
    >
      <main className="fc-frame">
        <StudioHeading
          title={stepTitles[step]}
          actions={
            !problem &&
            left &&
            right &&
            files && (
              <div className="fc-segmented study-steps" role="group" aria-label="Example steps">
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
            )
          }
        >
          <p>
            Historical Stellar testnet replay · 17 December 2026 · Team-controlled accounts. Trust files apply
            only to this demo.
          </p>
        </StudioHeading>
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
            <div className="flex flex-col gap-5">
              {step === 0 && (
                <>
                  <p className="m-0">
                    Your client needs a mix for Campaign {campaign}. Listen and inspect the three payouts. No
                    account or wallet needed.
                  </p>
                  <div className="study-player">
                    {([left, right] as const).map((review, i) => {
                      const slot = i ? 'b' : 'a'
                      return (
                        <button
                          key={slot}
                          className="study-track"
                          aria-pressed={side === slot}
                          onClick={() => choose(slot)}
                        >
                          <SleevePrint id={review.report.context.editionDigest ?? slot} />
                          <strong>Master {slot.toUpperCase()}</strong>
                        </button>
                      )
                    })}
                    <div className="console-player">{player.controls}</div>
                  </div>
                  <div className="sp-section-pager">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setPaymentSlot(side)}
                      >
                        <IconShieldCheck size={14} />
                        Inspect payments · Master {side.toUpperCase()}
                      </button>
                      <ActionDialog
                        label="Offline example files"
                        description="Download files from the historical demo."
                      >
                        {Object.entries(downloads).map(([group, files]) => (
                          <section key={group}>
                            <h3>{group}</h3>
                            {files.map(([name, path]) => (
                              <div key={path} className="mb-2">
                                <a
                                  className="fc-btn fc-btn-secondary fc-btn-sm"
                                  download
                                  href={new URL('examples/' + path, document.baseURI).href}
                                >
                                  {name}
                                </a>
                              </div>
                            ))}
                          </section>
                        ))}
                      </ActionDialog>
                      <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#home">
                        <IconArrowLeft size={14} />
                        Return home
                      </a>
                    </div>
                    <button type="button" className="fc-btn fc-btn-primary" onClick={() => next(1)}>
                      Check both licenses
                      <IconArrowRight size={14} />
                    </button>
                  </div>
                </>
              )}

              {step === 1 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="m-0">
                      Both purchases use the same audio. Compare the campaign checks below.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setPaymentSlot('a')}
                      >
                        <IconShieldCheck size={14} />
                        Inspect payments · Master A
                      </button>
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setPaymentSlot('b')}
                      >
                        <IconShieldCheck size={14} />
                        Inspect payments · Master B
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {([left, right] as const).map((review, i) => {
                      const slot = i ? 'b' : 'a'
                      return (
                        <div key={slot} className="sp-card-subtle flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <SleevePrint id={review.report.context.editionDigest ?? slot} />
                            <strong>Master {slot.toUpperCase()}</strong>
                          </div>
                          <StatusWord status={review.report.overall} />
                        </div>
                      )
                    })}
                  </div>

                  {renderCheckTable()}

                  <p className="m-0" role="status">
                    {match
                      ? 'Master ' + match + ' matches the brief for Campaign ' + campaign + '.'
                      : 'Neither file passed every check.'}
                  </p>

                  <div className="sp-section-pager">
                    <button type="button" className="fc-btn fc-btn-secondary" onClick={() => next(0)}>
                      <IconArrowLeft size={14} />
                      Listen
                    </button>
                    <button type="button" className="fc-btn fc-btn-primary" onClick={() => next(2)}>
                      Try another campaign
                      <IconArrowRight size={14} />
                    </button>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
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
                            Campaign {c}
                          </button>
                        ))}
                      </div>
                      <p className="m-0" role="status">
                        {match
                          ? 'Master ' + match + ' matches the brief for Campaign ' + campaign + '.'
                          : 'Neither file passed every check.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setPaymentSlot('a')}
                      >
                        Inspect payments · Master A
                      </button>
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setPaymentSlot('b')}
                      >
                        Inspect payments · Master B
                      </button>
                    </div>
                  </div>

                  {renderCheckTable()}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="m-0 room-note">
                      {changed
                        ? 'One sample changed in a local copy of Master ' +
                          campaign +
                          '. The payment evidence is untouched.'
                        : 'Disconnect and switch campaigns again. Then test a one-sample edit on the matching WAV.'}
                    </p>
                    {changed || (match === campaign && candidate?.audio?.master.length) ? (
                      <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={toggleSample}>
                        {changed ? 'Restore Master ' : 'Change one sample in Master '}
                        {campaign}
                      </button>
                    ) : null}
                  </div>

                  {!changed && match && (
                    <Scenarios
                      files={files}
                      order={left.report.context.orderDigest}
                      loadExtras={extrasRef.current ? () => extrasRef.current! : undefined}
                    />
                  )}
                  <ActionDialog
                    label={
                      changed ? 'Download original replay files' : 'Save this comparison for offline review'
                    }
                    description="Historical testnet replay"
                  >
                    <p className="room-note my-3">
                      {changed &&
                        'These downloads contain the unchanged originals. The one-sample edit stays in this tab. '}
                      Open the offline verifier and drop all three files together. These reference files only
                      cover the historical replay.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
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
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() =>
                          void saveExample(
                            { ...files, brief: campaign === 'A' ? files.brief : files.alternate },
                            campaign,
                          )
                        }
                      >
                        Campaign {campaign}.spcheck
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

                  <section className="study-report" key={campaign}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2>Reports for Campaign {campaign}</h2>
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
                </>
              )}
            </div>
          )}
        </section>
      </main>

      <Dialog.Root open={!!paymentReview} onOpenChange={(open) => !open && setPaymentSlot(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector inspector-wide">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Inspect payments · Master {paymentSlot?.toUpperCase()}</Dialog.Title>
                <Dialog.Description>
                  On-chain Stellar testnet transfers verified against the local evidence bundle.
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
            <div className="mt-4">{paymentReview && <Payments review={paymentReview} />}</div>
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
                  Collect these three independent inputs before opening a real delivery review.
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
                Ask the producer for the private StemProof WAV or the listening copy and matching evidence
                backup.
              </li>
              <li>Get the approved campaign brief from the client.</li>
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
