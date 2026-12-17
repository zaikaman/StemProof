import { useEffect, useRef, useState } from 'react'
import {
  AppShell,
  Fingerprint,
  IconAlert,
  IconArrowRight,
  IconChevronDown,
  IconFolder,
  IconShieldCheck,
  IconSliders,
  MessageCopy,
  SleevePrint,
  StudioHeading,
  formatUtcSeconds,
  navigation,
  openEditor,
  recordAction,
  takeVerifierFiles,
} from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'
import { Decision } from './Decision'
import { openVerifierFiles } from './campaign'
import { useSession, type Selection } from './session'
import { TrustDetailsBar, TrustToolbar } from './TrustInputs'
import { ReviewInput } from './ReviewInput'
import { Compare } from './Compare'
import { Findings, recoveryFor, StatusWord } from './Findings'
import { Payments } from './Payments'
import { Agreements } from './Agreements'
import { ReportActions } from './ReportActions'
import { disclaimer } from './report/model'
import { usePlayer } from './Player'
import type { Slot } from './files'
import type { Result } from './worker'

function completed(session: Selection, slot: Slot) {
  const state = session.reviews[slot]
  return state && 'result' in state ? state.result : undefined
}

function decisionHeadline(reasons: string[]): string {
  if (reasons.includes('CAMPAIGN_MISMATCH')) return 'This mix doesn’t match your campaign.'
  if (reasons.includes('EVIDENCE_MISSING')) return 'We couldn’t find licensing evidence in this WAV.'
  if (reasons.includes('NO_BRIEF')) return 'Add your campaign brief'
  const recovery = recoveryFor(reasons)
  if (recovery) return recovery
  if (reasons.includes('RECIPIENT_MISMATCH')) return 'This mix was licensed for another client.'
  if (reasons.includes('OUT_OF_SCOPE')) return 'The license doesn’t cover the intended use date.'
  if (reasons.includes('REVIEW_TERMS')) return 'A musician requires a person to review the agreement.'
  if (reasons.length) return 'Review the detailed checks before using this mix.'
  return 'This mix matches your campaign brief.'
}

function ReviewPanel({
  session,
  slot,
  result,
  hidePayments,
}: {
  session: Selection
  slot: Slot
  result: Result
  hidePayments?: boolean | undefined
}) {
  const { report } = result
  const c = report.context
  const single = !session.files['wav-a'] || !session.files['wav-b']
  const missing = report.overall === 'unknown' && report.findings.some((f) => f.reason === 'EVIDENCE_MISSING')
  const download = <ReportActions review={result} slot={slot} run={session.run} />
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'checks' | 'payments' | 'agreements'>('checks')
  const activeTab = hidePayments && tab === 'payments' ? 'checks' : tab
  return (
    <article className="fc-band review-panel" data-testid={'review-' + slot}>
      {!single && (
        <div className="review-panel-head">
          <div className="flex items-center gap-3 flex-wrap">
            {c.editionDigest && <SleevePrint id={c.editionDigest} />}
            <h2>Master {slot.toUpperCase()}</h2>
            <StatusWord status={report.overall} />
            <span className="review-filename">
              <bdi>{session.files[`wav-${slot}`]?.name}</bdi>
            </span>
          </div>
        </div>
      )}
      {!hidePayments && <Decision review={result} />}
      {!missing && (!single || report.overall !== 'pass') && download}
      <div className="review-more">
        <div className="review-more-bar">
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <IconSliders size={13} />
            {open ? 'Hide detailed checks' : 'View detailed checks'}
            <IconChevronDown size={13} />
          </button>
          <span className="review-more-hint">
            {hidePayments ? 'Checks · Agreements' : 'Checks · Payments · Agreements'}
          </span>
        </div>
        <div className="review-more-body mt-4" hidden={!open}>
          {missing && download}
          <div className="review-more-meta">
            {c.editionDigest && (
              <div className="edition-chip">
                <span>Edition</span>
                <Fingerprint label="Edition digest" value={c.editionDigest} />
              </div>
            )}
            <div className="fc-segmented" role="tablist" aria-label="Detailed inspection">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'checks'}
                className="fc-seg-btn"
                onClick={() => setTab('checks')}
              >
                Checks
              </button>
              {!hidePayments && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'payments'}
                  className="fc-seg-btn"
                  onClick={() => setTab('payments')}
                >
                  Payments
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'agreements'}
                className="fc-seg-btn"
                onClick={() => setTab('agreements')}
              >
                Agreements
              </button>
            </div>
          </div>

          {!single && c.backupUsed && (
            <p className="sp-alert sp-alert-info mt-3">
              Backup used. Identical stripped audio cannot identify the original purchase.
            </p>
          )}

          <div role="tabpanel" className="mt-4">
            {activeTab === 'checks' && <Findings report={report} />}
            {activeTab === 'payments' && !hidePayments && <Payments review={result} />}
            {activeTab === 'agreements' && <Agreements review={result} />}
          </div>
        </div>
      </div>
    </article>
  )
}

export function Review({ brief = false }: { brief?: boolean }) {
  const isSite = Boolean(import.meta.env.STEMPROOF_SITE)
  const [reset, resetForm] = useState(0)
  const [compare, showCompare] = useState(false)
  const session = useSession()
  useEffect(() => {
    if (!import.meta.env.STEMPROOF_SITE) return
    const handed = takeVerifierFiles()
    if (handed) {
      session.replace({
        'wav-a': handed.wav,
        ...(handed.backup && { 'backup-a': handed.backup }),
        ...(handed.brief && { brief: handed.brief }),
        ...(handed.policy && { policy: handed.policy }),
        ...(handed.validators && { validators: handed.validators }),
      })
    }
  }, [])
  const a = completed(session, 'a')
  const b = completed(session, 'b')
  const [active, setActive] = useState<Slot>('a')
  const [packageError, reportPackage] = useState('')
  const campaignPicker = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  async function loadFiles(files: File[]) {
    reportPackage('')
    const previous = session.files
    const id = ++request.current
    const run = session.run.current
    try {
      const inputs = await openVerifierFiles(files, previous)
      if (request.current !== id || session.run.current !== run) return
      editFiles(undefined)
      session.replace(inputs)
      setActive('a')
      flip(false)
    } catch (error) {
      if (request.current !== id || session.run.current !== run) return
      reportPackage(
        error instanceof Error ? error.message : 'Selected files could not be opened. Check the file types.',
      )
    }
  }
  const opening = !compare && !session.files['wav-a'] && !session.files['wav-b']
  const [reverse, flip] = useState(false)

  const slot: Slot = a && b ? active : b ? 'b' : 'a'
  const result = slot === 'a' ? a : b
  useEffect(() => {
    if (result && import.meta.env.STEMPROOF_SITE)
      recordAction(
        'verification',
        result.report.overall === 'pass'
          ? 'Checks passed'
          : result.report.overall === 'fail'
            ? 'Checks failed'
            : 'More evidence needed',
      )
  }, [result])
  const file = session.files[`wav-${slot}`]
  const title = file?.name.replace(/\.wav$/i, '') || file?.name
  const reasons = result?.report.findings.filter((f) => f.status !== 'pass').map((f) => f.reason) ?? []
  const { brief: campaign, policy, validators } = session.files
  const backup = session.files[`backup-${slot}`]
  const missing = result?.report.overall === 'unknown' && reasons.includes('EVIDENCE_MISSING')
  const passed = result?.report.overall === 'pass'
  const original = result?.manifest?.edition.recipe.slice(2, 4) === '00'
  const hasAnyFile = Object.keys(session.files).length > 0

  const [editingRun, editFiles] = useState<number>()
  const editingFiles = editingRun === session.run.current
  const complete = Boolean(
    campaign &&
      policy &&
      validators &&
      !session.error &&
      !packageError &&
      (a || b) &&
      (!session.files['wav-a'] || a) &&
      (!session.files['wav-b'] || b) &&
      [a, b].every((item) => !item || (item.manifest && item.report.overall !== 'unknown')),
  )
  const resultsOnly = complete && !editingFiles
  const filesOnly = complete && editingFiles
  const player = usePlayer(filesOnly ? undefined : result)

  const checklist = (
    <div
      key="checklist"
      className="console-toolbar"
      hidden={resultsOnly || (!!missing && !brief && !campaign && !policy && !validators)}
    >
      <TrustToolbar key={reset} session={session} brief={brief && reset === 0} />
    </div>
  )
  const needsFiles = !missing && !passed && result?.report.overall !== 'fail'

  const sidebarFooter = (
    <div className="fc-side-status">
      <div className="flex items-center justify-between gap-2">
        <span className="mode-pill">{'Offline'}</span>
        <span className="sp-mono text-xs text-[var(--muted)]">In memory</span>
      </div>
      <div className="side-trust-dots">
        {(['brief', 'policy', 'validators'] as const).map((k) => (
          <span key={k} className={'dot-item' + (session.files[k] ? ' ok' : '')}>
            <i />
            {k}
          </span>
        ))}
      </div>
    </div>
  )

  return (
    <AppShell
      className="viewer"
      homeHref={isSite ? '#home' : undefined}
      groups={isSite ? navigation('verify') : []}
      hideHelp={!isSite}
      sidebarFooter={isSite ? sidebarFooter : undefined}
      sidebarFooterCollapsed={
        isSite ? (
          <div className="fc-rail-badge" title={'Offline · In memory'}>
            <span className="fc-rail-dot" />
          </div>
        ) : undefined
      }
      headerLeft={
        isSite ? (
          <div className="flex items-center gap-2">
            <span className="fc-topbar-title">Verify a file</span>
          </div>
        ) : (
          <div className="offline-brand-bar">
            <div className="fc-brand-link">
              <Mark />
              <span className="fc-brand-name">StemProof</span>
            </div>
            <span className="offline-brand-sep" aria-hidden="true" />
            <span className="fc-topbar-title">Offline verifier</span>
          </div>
        )
      }
      headerRight={
        isSite ? undefined : (
          <div className="offline-header-status">
            <div className="side-trust-dots offline-trust-dots" aria-label="Loaded trust inputs">
              {(['brief', 'policy', 'validators'] as const).map((k) => (
                <span key={k} className={'dot-item' + (session.files[k] ? ' ok' : '')}>
                  <i />
                  {k}
                </span>
              ))}
            </div>
            <span className="mode-pill">Offline</span>
          </div>
        )
      }
    >
      <main
        className="fc-frame"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const files = Array.from(e.dataTransfer.files)
          if (files.length) void loadFiles(files)
        }}
      >
        <StudioHeading
          actions={
            <div className="campaign-open">
              <div className="flex flex-wrap items-center gap-2">
                {complete && (
                  <button
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    type="button"
                    onClick={() => editFiles(filesOnly ? undefined : session.run.current)}
                  >
                    <IconFolder size={14} />
                    {filesOnly ? 'Show results' : 'Manage files'}
                  </button>
                )}
                <label hidden={resultsOnly} className="fc-btn fc-btn-secondary fc-btn-sm relative">
                  <input
                    ref={campaignPicker}
                    className="sr-only"
                    aria-label="Open campaign and recordings"
                    type="file"
                    multiple
                    accept=".wav,.stpf,.spteam,.json,.toml"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || [])
                      e.target.value = ''
                      if (files.length) void loadFiles(files)
                    }}
                  />
                  <IconFolder size={14} /> Open files
                </label>
                {hasAnyFile && (
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-sm"
                    onClick={() => {
                      editFiles(undefined)
                      requestAnimationFrame(() => campaignPicker.current?.focus())
                      reportPackage('')
                      session.select()
                      resetForm((n) => n + 1)
                      showCompare(false)
                      flip(false)
                      setActive('a')
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
              <span className="room-note" hidden={resultsOnly}>
                WAVs + brief.json + review-kit.spteam
              </span>
            </div>
          }
          title={
            result && file ? (
              <bdi>{title?.toLowerCase() === slot ? 'Master ' + slot.toUpperCase() : title}</bdi>
            ) : (
              'Review a mix'
            )
          }
        >
          {!file && <p>Check a WAV against the client’s brief and payment evidence on this device.</p>}
          {result && (
            <div className="review-verdict" role="status">
              {!(a && b) && (
                <span data-testid={'status-' + slot}>
                  <StatusWord status={result.report.overall} />
                </span>
              )}
              <span className="decision-reason">
                {decisionHeadline(
                  result.report.overall === 'fail'
                    ? result.report.findings.filter((f) => f.status === 'fail').map((f) => f.reason)
                    : reasons,
                )}
              </span>
            </div>
          )}
          {a && b && (
            <div className="fc-segmented master-switch mt-3" role="group" aria-label="Active master">
              {(['a', 'b'] as const).map((s) => {
                const item = s === 'a' ? a : b
                return (
                  <button
                    key={s}
                    type="button"
                    className="switch"
                    aria-pressed={slot === s}
                    onClick={() => setActive(s)}
                  >
                    Master {s.toUpperCase()}
                    <span data-testid={'status-' + s}>
                      <StatusWord status={item.report.overall} />
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </StudioHeading>
        <section className="fc-band console-band">
          {packageError && (
            <p role="alert" className="sp-alert sp-alert-fail">
              {packageError}
            </p>
          )}
          <div className={opening ? 'review-workspace opening' : 'review-workspace'}>
            <section className="review-source" hidden={resultsOnly}>
              <div className="review-first">
                <h3>1. Producer’s mix</h3>
                {!session.files['wav-b'] && (
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => showCompare(!compare)}
                  >
                    {compare ? 'Use one mix' : 'Compare another mix'}
                  </button>
                )}
              </div>
              <div
                className={'console-masters' + (!compare && !session.files['wav-b'] ? ' single-master' : '')}
              >
                <ReviewInput
                  opening={opening}
                  slot="a"
                  session={session}
                  active={Boolean(a && slot === 'a')}
                />
                <div hidden={!compare && !session.files['wav-b']}>
                  <ReviewInput slot="b" session={session} active={Boolean(b && slot === 'b')} />
                </div>
              </div>

              {opening && (
                <p className="sp-field-hint review-guidance">
                  Drop your WAV together with brief.json and review-kit.spteam, or choose each file separately.
                </p>
              )}
            </section>
            {needsFiles && checklist}
            {result && !filesOnly && (
              <div key={slot + ':' + session.run.current} className="console-player">
                {missing ? (
                  <div className="review-next review-next-alert">
                    <div className="review-next-row">
                      <div className="review-next-summary">
                        <IconAlert size={16} />
                        <p>
                          This may be a listening copy. Ask the producer for the original private WAV or its
                          matching evidence backup. We can’t check the license yet.
                        </p>
                      </div>
                      <MessageCopy
                        label="Copy request for producer"
                        text="Could you send me the private StemProof WAV for this mix or its matching .stpf evidence backup? I can’t check the license from the listening copy alone."
                      />
                    </div>
                  </div>
                ) : result.report.overall === 'fail' ? (
                  <div className="review-next review-next-alert">
                    <div className="review-next-row">
                      <div className="review-next-summary">
                        <IconAlert size={16} />
                        <p>
                          {reasons.includes('CAMPAIGN_MISMATCH')
                            ? 'Confirm the brief with the client and request the version licensed for this campaign before publishing.'
                            : 'Ask the producer to check this delivery before you use it.'}
                        </p>
                      </div>
                      <MessageCopy
                        label="Copy message to producer"
                        text={
                          reasons.includes('CAMPAIGN_MISMATCH')
                            ? 'This mix does not match our campaign brief. Could you send the private WAV licensed for our campaign?'
                            : 'This delivery failed a StemProof check. Could you review it and send the original private WAV and matching evidence?'
                        }
                      />
                    </div>
                  </div>
                ) : (
                  passed && (
                    <div className="review-next review-next-pass">
                      <div className="review-next-row">
                        <div className="review-next-summary">
                          <IconShieldCheck size={16} />
                          <p>
                            The signed permissions cover this campaign on{' '}
                            {formatUtcSeconds(result.report.context.useAt)}. The testnet payment evidence
                            covers all three musicians.
                          </p>
                        </div>
                        {import.meta.env.STEMPROOF_SITE &&
                          file &&
                          campaign &&
                          policy &&
                          validators &&
                          original && (
                            <button
                              className="fc-btn fc-btn-secondary fc-btn-sm"
                              onClick={() =>
                                openEditor({
                                  wav: file,
                                  brief: campaign,
                                  policy,
                                  validators,
                                  ...(backup ? { backup } : {}),
                                })
                              }
                            >
                              Check editing permissions in Editor
                            </button>
                          )}
                      </div>
                      {result.report.context.backupUsed && (
                        <p className="sp-alert sp-alert-info">
                          Backup used. Identical stripped audio cannot identify the original purchase.
                        </p>
                      )}
                    </div>
                  )
                )}
                {(result.manifest || (passed && (!session.files['wav-a'] || !session.files['wav-b']))) && (
                  <div className="console-controls-row">
                    {result.manifest && (
                      <div className="fc-segmented" role="group" aria-label="Inspection view">
                        <button type="button" aria-pressed={!reverse} onClick={() => flip(false)}>
                          Listen
                        </button>
                        <button type="button" aria-pressed={reverse} onClick={() => flip(true)}>
                          License &amp; splits
                        </button>
                      </div>
                    )}
                    {passed && (!session.files['wav-a'] || !session.files['wav-b']) && (
                      <ReportActions review={result} slot={slot} run={session.run} />
                    )}
                  </div>
                )}
                {!missing && player.controls}

                {!missing && !reverse && player.tracks}
                {reverse && result.manifest && (
                  <div className="splits-inset">
                    <Payments review={result} />
                  </div>
                )}
              </div>
            )}

            {!needsFiles && checklist}
          </div>

          <TrustDetailsBar session={session} />
          {!file && import.meta.env.STEMPROOF_SITE && (
            <div className="review-examples">
              <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#listen">
                <span>Try the example</span>
                <IconArrowRight size={14} />
              </a>
              <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio">
                <span>Open licensing studio</span>
                <IconArrowRight size={14} />
              </a>
            </div>
          )}
        </section>

        {a && b && !filesOnly && (
          <div className="fc-band fc-band-tight">
            <Compare a={a} b={b} />
          </div>
        )}

        {(a || b) && !filesOnly && (
          <div className="reports">
            {a && (
              <ReviewPanel
                key={'a' + session.run.current}
                session={session}
                slot="a"
                result={a}
                hidePayments={slot === 'a' && reverse}
              />
            )}
            {b && (
              <ReviewPanel
                key={'b' + session.run.current}
                session={session}
                slot="b"
                result={b}
                hidePayments={slot === 'b' && reverse}
              />
            )}
          </div>
        )}

        <footer className="fc-band viewer-footer">
          <p>{disclaimer}</p>
        </footer>
      </main>
    </AppShell>
  )
}
