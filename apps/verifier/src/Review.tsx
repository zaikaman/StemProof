import { Approval,type Outcome } from './Approval'
import { Batch } from './Batch'
import './verifier-tools.css'
import { useEffect, useRef, useState } from 'react'
import {
  ProductionSummary, AppShell,
  Fingerprint,
  IconAlert,
  IconArrowRight,
  IconFile,
  IconFolder,
  IconLayers,
  IconShieldCheck,
  MessageCopy,
  StatusBadge,
  StudioHeading,
  ViewTabs,
  formatUtcSeconds,
  navigation,
  openEditor,
  recordAction,
  takeVerifierFiles,
} from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'
import { BriefBuilder } from './BriefBuilder'
import { Decision } from './Decision'
import { openVerifierFiles } from './campaign'
import { useSession, type Selection } from './session'
import { TrustDetailsBar, TrustToolbar } from './TrustInputs'
import { ReviewInput } from './ReviewInput'
import { Compare } from './Compare'
import { Findings, recoveryFor, StatusWord } from './Findings'
import { ComplianceReview } from './ComplianceReview'
import { ConfidentialReview } from './ConfidentialReview'
import { multitrackTransfers, Payments } from './Payments'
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
  return 'Review the detailed checks before using this mix.'
}

function ReviewPanel({ session, slot, result, tracks,decision }: {
  decision:Outcome|undefined
  session: Selection
  slot: Slot
  result: Result
  tracks: React.ReactNode
}) {
  const { report, manifest } = result
  const { editionDigest, backupUsed } = report.context
  const linked=decision && decision.service==='pass' && decision.browser==='pass' &&
    decision.event.editionDigest && decision.event.editionDigest===editionDigest &&
    decision.event.orderDigest===report.context.orderDigest && decision.event.campaignId===report.context.campaignId
  const approval=linked&&decision?decision.event.decision+' / '+decision.decidedAt+' / Preview match '+decision.audio+' / Later decisions unknown':undefined
  const [tab, setTab] = useState(manifest ? 'Listen' : 'Checks')
  const views = manifest ? ['Listen', 'Payments', 'Agreements', 'Checks']
    : multitrackTransfers(result) ? ['Checks', 'Payments'] : ['Checks']
  return (
    <article className="review-panel" data-testid={'review-' + slot}>
      <div className="console-controls-row">
        <ViewTabs label="Inspection view" className="inspect-views" panel="active-evidence"
          views={views.map(name => ({ id: name, label: name }))} value={tab} onChange={setTab} />
        <ReportActions
          review={result}
          slot={slot}
          run={session.run}
          inputSummary={`Brief: ${session.source('brief')}. Policy: ${session.source('policy')}. Validators: ${session.source('validators')}.`}
        />
      </div>
      <ProductionSummary key={slot+(report.context.editionDigest??'')+session.run.current} data={{
          edition:report.context.editionDigest??report.context.orderDigest??'unknown',
          ...(approval?{approval}:{}),
          master:report.context.masterDigest,network:report.context.networkId,
          source:'Offline file review · Live or historical origin unconfirmed',
          campaign:report.context.campaignId,transaction:report.context.txHash,
          backup:backupUsed?'Keep the matching .stpf used here':report.findings.some(f=>f.reason==='EVIDENCE_MISSING')?'Request the matching .stpf from the producer':'Keep embedded evidence with the WAV',
          credits:manifest?.purchase.items.map(item=>({credit:'Source '+item.source,validFrom:item.validFrom,validUntil:item.validUntil,useCode:item.useCode,edits:item.grantedFlags}))??[],
          checks:report.findings.map(f=>f.check+' / '+f.status+' / '+f.reason)
        }}/>
        {backupUsed && report.overall !== 'pass' && <p className="sp-alert sp-alert-info">
        Backup used. Identical stripped audio cannot identify the original purchase.
      </p>}
      <div id="active-evidence" role="tabpanel" aria-label={tab}>
        <div hidden={tab !== 'Listen'}>
          {tracks}
          <details className="clearance">
            <summary>Campaign permissions</summary>
            <Decision review={result} />
          </details>
        </div>
        {tab === 'Payments' && <Payments review={result} />}
        {tab === 'Agreements' && <Agreements review={result} />}
        {tab === 'Checks' && <>
          {editionDigest && <Fingerprint label="Edition digest" value={editionDigest} />}
          <Findings report={report} />
        </>}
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
      }, { origin: handed.origin === 'review' ? 'Producer-supplied' : 'Studio purchase' })
    }
  }, [])
  const a = completed(session, 'a')
  const b = completed(session, 'b')
  const [active, setActive] = useState<Slot>('a')
  const [decision,setDecision]=useState<Outcome>()
  const [packageError, reportPackage] = useState('')
  const campaignPicker = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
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
    } catch (error) {
      if (request.current !== id || session.run.current !== run) return
      reportPackage(
        error instanceof Error ? error.message : 'Selected files could not be opened. Check the file types.',
      )
    }
  }
  const hasTrustInput = Boolean(session.files.brief || session.files.policy || session.files.validators)
  const opening = !compare && !session.files['wav-a'] && !session.files['wav-b']
  const calmOpening = opening && !hasTrustInput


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
  const producerLoaded = Boolean(session.files['wav-a'] || session.files['wav-b'])
  const matchLabel = session.confirmed
    ? 'Independent review confirmed by you'
    : session.source('brief') === 'Producer-supplied'
      ? 'Matches producer-supplied brief'
      : 'Matches supplied brief'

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
      hidden={calmOpening || resultsOnly || (!!missing && !brief && !campaign && !policy && !validators)}
    >
      <TrustToolbar key={reset} session={session} brief={brief && reset === 0 && !calmOpening && !campaign} />
    </div>
  )
  const campaignInput = (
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
  )
  const needsFiles = !missing && !passed && result?.report.overall !== 'fail'

  return (
    <AppShell
      className="viewer"
      homeHref={isSite ? '#home' : undefined}
      groups={isSite ? navigation('verify') : []}
      hideHelp={!isSite}
      tutorialScope={isSite ? 'site' : 'verify'}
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
            <div className="side-trust-dots offline-trust-dots" aria-label="Delivery file">
              <span className={'dot-item' + (producerLoaded ? ' ok' : '')}>
                <i />
                Producer mix
              </span>
            </div>
            <span className="offline-trust-sep" aria-hidden="true" />
            <div className="side-trust-dots offline-trust-dots" aria-label="Loaded review inputs">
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
          headingRef={heading}
          actions={
            <div className="campaign-open">
              <div className="flex flex-wrap items-center gap-2">
                {campaign && (
                  <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                    <input
                      className="sr-only"
                      type="file"
                      accept=".json,application/json"
                      aria-label="Use my own brief"
                      onChange={event => {
                        const file = event.target.files?.[0]
                        if (file) session.select('brief', file)
                        event.target.value = ''
                      }}
                    />
                    <IconFile size={13} /> Use my own brief
                  </label>
                )}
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
                <label hidden={calmOpening || resultsOnly} className="fc-btn fc-btn-secondary fc-btn-sm relative">
                  {!calmOpening && campaignInput}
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
                      setActive('a')
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
              <span className="room-note" hidden={calmOpening || resultsOnly}>
                WAVs, brief and review kit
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
          {!file && <p>Drop a WAV to check if it’s licensed for your campaign.</p>}
          {result && (
            <div className="review-verdict" role="status">
              {!(a && b) && (
                <span data-testid={'status-' + slot}>
                  <StatusWord status={result.report.overall} />
                </span>
              )}
              <span className="decision-reason">
                {passed ? matchLabel : decisionHeadline(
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
        <section className="fc-console console-band">
          {packageError && (
            <p role="alert" className="sp-alert sp-alert-fail">
              {packageError}
            </p>
          )}
          <div className={calmOpening ? 'review-workspace calm-opening' : opening ? 'review-workspace opening' : 'review-workspace'}>
            <section className="review-source" hidden={resultsOnly}>
              {!calmOpening && (
                <div className="review-first">
                  <div className="review-source-title">
                    <h3>Producer’s mix</h3>
                    <StatusBadge tone="neutral">Delivery</StatusBadge>
                  </div>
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
              )}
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
                  {calmOpening ? (
                    <>
                      Drop a WAV here, or{' '}
                      <label className="relative review-multi-link">
                        {campaignInput}
                        <span>select multiple files</span>
                      </label>
                      .
                    </>
                  ) : (
                    'Drop the producer’s WAV or backup here. Add your brief and review kit separately.'
                  )}
                </p>
              )}
            </section>
            {needsFiles && checklist}
            {result && !filesOnly && (
              <div key={slot + ':' + session.run.current} className="console-player">
                {!missing && player.controls}
                {missing ? (
                  <div className="review-next review-next-alert">
                    <div className="review-next-row">
                      <div className="review-next-summary">
                        <IconAlert size={16} />
                        <p>
                          This may be a listening WAV. Ask the producer for the private licensed WAV or its
                          matching private evidence backup. We can’t check the license yet.
                        </p>
                      </div>
                      <MessageCopy
                        label="Copy request for producer"
                        text="Could you send me the private licensed WAV for this mix or its matching private evidence backup (.stpf)? I can’t check the license from the listening WAV alone."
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
                            ? 'This mix does not match our campaign brief. Could you send the private licensed WAV for our campaign?'
                            : 'This delivery failed a StemProof check. Could you review it and send the private licensed WAV and matching evidence?'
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
                            {!session.confirmed && 'Confirm the brief with your client and check the policy and validators independently. '}
                            The signed permissions cover this campaign on{' '}
                            {formatUtcSeconds(result.report.context.useAt)}. The testnet payment evidence
                            covers the transfers listed in the receipt.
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
                <ReviewPanel decision={decision} session={session} slot={slot} result={result} tracks={!missing && player.tracks} />
              </div>
            )}

            {!needsFiles && checklist}
          </div>

          <TrustDetailsBar session={session} />
          {!file && import.meta.env.STEMPROOF_SITE && (
            <div className={calmOpening ? 'review-examples calm-examples' : 'review-examples'}>
              <a className={calmOpening ? 'review-example-link' : 'fc-btn fc-btn-secondary fc-btn-sm'} href="#listen">
                <span>Try the example</span>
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

        <section className="vt-more" aria-label="More tools">
          <h2 className="vt-more-heading">More tools</h2>
          <div className="vt-more-list">
            {calmOpening && (
              <div className="vt-more-quick">
                <button
                  type="button"
                  className="vt-more-action"
                  onClick={() => showCompare(true)}
                >
                  <IconLayers size={15} className="vt-row-icon" />
                  <span>Compare another mix</span>
                </button>
                <BriefBuilder
                  className="vt-more-action"
                  existing={false}
                  initial={brief && reset === 0 && !campaign}
                  onApply={(generated) => session.select('brief', generated, 'Created here')}
                />
              </div>
            )}
            <ConfidentialReview key={reset} />
            <ComplianceReview key={"zk-"+reset} />
            <Batch files={session.files} open={inputs => {
              request.current++
              editFiles(undefined)
              reportPackage('')
              showCompare(false)
              setActive('a')
              session.replace(inputs)
              requestAnimationFrame(() => {
                heading.current?.focus()
                heading.current?.scrollIntoView({ block: 'center' })
              })
            }} />
            <Approval onResult={setDecision}/>
          </div>
        </section>

        <footer className="fc-band viewer-footer">
          <p>{disclaimer}</p>
        </footer>
      </main>
    </AppShell>
  )
}
