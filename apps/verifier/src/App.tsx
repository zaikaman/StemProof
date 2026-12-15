import { useState } from 'react'
import { Mark } from '@stemproof/ui/site'
import {
  AppShell,
  Fingerprint,
  GridTick,
  IconFolder,
  IconKey,
  IconLayers,
  IconShieldCheck,
  SoundField,
  SleevePrint,
  type NavGroup,
} from '@stemproof/ui'
import { useSession, type Selection } from './session'
import { TrustDetailsBar, TrustToolbar } from './TrustInputs'
import { ReviewInput } from './ReviewInput'
import { Compare } from './Compare'
import { Findings, StatusWord } from './Findings'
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
  if (reasons.includes('CAMPAIGN_MISMATCH')) return 'Different campaign'
  if (reasons.includes('NO_BRIEF')) return 'Add your campaign brief'
  if (reasons.includes('NO_POLICY')) return 'Supply policy and validators'
  if (reasons.length) return 'Check findings below'
  return 'Matches your brief'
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
  return (
    <article className="fc-band review-panel" data-testid={'review-' + slot}>
      <div className="review-panel-head">
        <div className="flex items-center gap-3 flex-wrap">
          {c.editionDigest && <SleevePrint id={c.editionDigest} />}
          <h2>Master {slot.toUpperCase()}</h2>
          <StatusWord status={report.overall} />
          <span className="review-filename">
            <bdi>{session.files[`wav-${slot}`]?.name}</bdi>
          </span>
        </div>
        {c.editionDigest && (
          <div className="edition-chip">
            <span>Edition</span>
            <Fingerprint label="Edition digest" value={c.editionDigest} />
          </div>
        )}
      </div>

      {c.backupUsed && (
        <p className="sp-alert sp-alert-info mt-3">
          Backup used. Identical stripped audio cannot identify the original purchase.
        </p>
      )}

      <ReportActions review={result} slot={slot} run={session.run} />
      <Findings report={report} />
      {!hidePayments && <Payments review={result} />}
      <Agreements review={result} />
    </article>
  )
}

export function App() {
  const session = useSession()
  const a = completed(session, 'a')
  const b = completed(session, 'b')
  const [active, setActive] = useState<Slot>('a')
  const [dragging, setDragging] = useState(false)
  const [reverse, flip] = useState(false)

  const slot: Slot = a && b ? active : b ? 'b' : 'a'
  const result = slot === 'a' ? a : b
  const player = usePlayer(result)
  const file = session.files[`wav-${slot}`]
  const title = file?.name.replace(/\.wav$/i, '') || file?.name
  const reasons = result?.report.findings.filter((f) => f.status !== 'pass').map((f) => f.reason) ?? []
  const hasAnyFile = Object.keys(session.files).length > 0

  const groups: NavGroup[] = [
    {
      title: 'Verify',
      items: [
        {
          id: 'verify',
          label: 'Verify WAV',
          icon: <IconShieldCheck />,
          active: true,
        },
      ],
    },
  ]

  if (import.meta.env.STEMPROOF_SITE) {
    groups.push({
      title: 'Studio',
      items: [
        {
          id: 'workspace',
          label: 'Workspace',
          icon: <IconFolder />,
          active: false,
          href: '#workspace',
        },
        {
          id: 'contributor',
          label: 'Contributor',
          icon: <IconKey />,
          active: false,
          href: '#contributor',
        },
        {
          id: 'examples',
          label: 'Examples',
          icon: <IconLayers />,
          active: false,
          href: '#examples',
        },
      ],
    })
  }

  const sidebarFooter = (
    <div className="fc-side-status">
      <div className="flex items-center justify-between gap-2">
        <span className="offline">Offline</span>
        <span className="sp-mono text-xs text-[var(--alpha-56)]">In memory</span>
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
      homeHref="#home"
      groups={groups}
      sidebarFooter={sidebarFooter}
      sidebarFooterCollapsed={
        <div className="fc-rail-badge" title="Offline · In memory">
          <span className="fc-rail-dot" />
        </div>
      }
      headerLeft={
        <div className="flex items-center gap-2">
          <span className="topbar-label">Verifier</span>
          {result && <StatusWord status={result.report.overall} />}
        </div>
      }
      headerRight={
        hasAnyFile ? (
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => session.select()}>
            Reset
          </button>
        ) : undefined
      }
    >
      <main className="fc-frame">
        <section className="fc-band console-band">
          <GridTick className="fc-tick-bl" />
          <GridTick className="fc-tick-br" />

          <div className="console-head">
            <h1>
              {result && file ? (
                <bdi>{title?.toLowerCase() === slot ? 'Master ' + slot.toUpperCase() : title}</bdi>
              ) : (
                'Review a mix'
              )}
            </h1>
            {a && b && (
              <div className="fc-segmented" role="group" aria-label="Active master">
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
                      Master {s.toUpperCase()} · {item.report.overall}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="fc-console mt-4">
            <div className="console-masters">
              <ReviewInput
                slot="a"
                session={session}
                active={Boolean(a && slot === 'a')}
                onSelect={a && b ? () => setActive('a') : undefined}
              />
              <ReviewInput
                slot="b"
                session={session}
                active={Boolean(b && slot === 'b')}
                onSelect={a && b ? () => setActive('b') : undefined}
              />
            </div>

            {result && (
              <div key={slot + ':' + session.run.current} className="console-player">
                <div className="console-verdict-row">
                  <div className="flex items-center gap-3 flex-wrap">
                    <StatusWord status={result.report.overall} />
                    <span className="decision-reason">{decisionHeadline(reasons)}</span>
                  </div>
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
                </div>

                {player.controls}

                {!reverse && player.tracks}
                {reverse && result.manifest && (
                  <div className="splits-inset">
                    <Payments review={result} />
                  </div>
                )}
              </div>
            )}

            <div className="console-toolbar">
              <TrustToolbar session={session} />
            </div>
          </div>

          <TrustDetailsBar session={session} />
        </section>

        {!session.files['wav-a'] && !session.files['wav-b'] && (
          <SoundField scene="mix">
            <label
              className={dragging ? 'record-drop over' : 'record-drop'}
              htmlFor="primary-master"
              onDragEnter={() => setDragging(true)}
              onDragLeave={() => setDragging(false)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault()
                setDragging(false)
                const files = e.dataTransfer.files
                if (files.length === 1 && files[0]) session.select('wav-a', files[0])
              }}
            >
              <span className="record-disc" aria-hidden="true"><Mark /></span>
              <span className="record-caption">Drop a WAV here or <u>browse</u></span>
            </label>
          </SoundField>
        )}

        {a && b && (
          <div className="fc-band fc-band-tight">
            <GridTick className="fc-tick-bl" />
            <GridTick className="fc-tick-br" />
            <Compare a={a} b={b} />
          </div>
        )}

        {(a || b) && (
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
