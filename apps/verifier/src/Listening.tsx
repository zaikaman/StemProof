import { useEffect, useState } from 'react'
import { AppShell, navigation, SleevePrint } from '@stemproof/ui'
import { loadComparison } from '@stemproof/studio-host'
import { useSession } from './session'
import { usePlayer } from './Player'
import { ReportActions } from './ReportActions'
import { StatusWord } from './Findings'
import { Payments } from './Payments'
import { Compare } from './Compare'
import { disclaimer } from './report/model'

export function Listening() {
  const session = useSession()
  const [files, set] = useState<Awaited<ReturnType<NonNullable<typeof loadComparison>>>>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [side, choose] = useState<'a' | 'b'>('a')
  const [step, next] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fail('')
    void loadComparison?.(controller.signal)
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
  const player = usePlayer(current)
  const problem =
    error || session.error || [a, b].map((s) => (s && 'error' in s ? s.error : '')).find(Boolean)
  const campaign = files && session.files.brief === files.alternate ? 'B' : 'A'
  const match = left?.report.overall === 'pass' ? 'A' : right?.report.overall === 'pass' ? 'B' : undefined
  return (
    <AppShell
      className="viewer"
      homeHref="#app"
      groups={navigation('examples')}
      headerLeft={<strong>Guided example</strong>}
    >
      <main className="fc-frame">
        <section className="room">
          <h1>{['Can you hear a difference?', 'Which license matches?', 'Change the campaign'][step]}</h1>
          <p className="room-note">
            Historical testnet purchases · 15 December 2026 · Team-controlled accounts. Example trust files apply here only.
          </p>
          {problem ? (
            <div role="alert">
              {problem}{' '}
              <button className="fc-btn fc-btn-secondary" onClick={() => retry(attempt + 1)}>
                Retry
              </button>
            </div>
          ) : !left || !right || !files ? (
            <p role="status">Checking both masters…</p>
          ) : (
            <>
              <p className="mb-4">
                {step === 0
                  ? 'Listen to each master, or go straight to the evidence. Your client needs a mix for Campaign A.'
                  : step === 1
                    ? 'Both purchases use the same audio. Compare the campaign checks below.'
                    : 'Switch the brief and watch the results change. The recordings and payments stay the same.'}
              </p>
              {step === 2 && (
                <div className="fc-segmented mb-4">
                  {(['A', 'B'] as const).map((c) => (
                    <button
                      key={c}
                      aria-pressed={campaign === c}
                      onClick={() => session.select('brief', c === 'A' ? files.brief : files.alternate)}
                    >
                      Campaign {c}
                    </button>
                  ))}
                </div>
              )}
              <div className="fc-console">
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
                      {step > 0 && <StatusWord status={review.report.overall} />}
                    </button>
                  )
                })}
                <div className="console-player">{player.controls}</div>
              </div>
              {step > 0 && (
                <>
                  <div className="overflow-x-auto mt-4">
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
                  {([left, right] as const).map((review, i) => (
                    <details key={i} className="sp-disclosure mt-3">
                      <summary>Inspect payments · Master {i ? 'B' : 'A'}</summary>
                      <Payments review={review} />
                    </details>
                  ))}
                  <p className="mt-4" role="status">
                    {match
                      ? 'Master ' + match + ' matches the brief for Campaign ' + campaign + '.'
                      : 'Neither file passed every check.'}
                  </p>
                </>
              )}
              {step < 2 ? (
                <button className="fc-btn fc-btn-primary mt-4" onClick={() => next(step + 1)}>
                  {step ? 'Try another campaign' : 'Check both licenses'}
                </button>
              ) : (
                <>
                  <section className="study-report" key={campaign}>
                    <h2>Reports for Campaign {campaign}</h2>
                    {match && (
                      <ReportActions
                        review={match === 'A' ? left : right}
                        slot={match === 'A' ? 'a' : 'b'}
                        run={session.run}
                        example
                      />
                    )}
                    {([left, right] as const).map(
                      (review, i) =>
                        review.report.overall !== 'pass' && (
                          <details key={i}>
                            <summary>
                              Master {i ? 'B' : 'A'} · {review.report.overall} report
                            </summary>
                            <ReportActions review={review} slot={i ? 'b' : 'a'} run={session.run} example />
                          </details>
                        ),
                    )}
                    <Compare a={left} b={right} />
                    <p className="room-note">{disclaimer}</p>
                  </section>
                  <section className="study-report">
                    <h2>Checking your own mix</h2>
                    <p>
                      The example filled in three things for you. For a real delivery, collect each one
                      separately.
                    </p>
                    <ol className="list-decimal pl-5 space-y-2">
                      <li>
                        Ask the producer for the private StemProof WAV or the listening copy and matching
                        evidence backup.
                      </li>
                      <li>Get the approved campaign brief from the client.</li>
                      <li>
                        Get the review kit or both review files directly from your independent reviewer.
                      </li>
                    </ol>
                    <div className="study-actions">
                      <a className="fc-btn fc-btn-primary" href="#verify">
                        Verify my own WAV
                      </a>
                      <a className="fc-btn fc-btn-secondary" href="#new">
                        Start a project
                      </a>
                    </div>
                  </section>
                </>
              )}
            </>
          )}
          <div className="mt-4">
            <a className="sp-link-btn mr-4" href="#examples">Offline example files</a>
            <a className="sp-link-btn" href="#app">
              Return home
            </a>
          </div>
        </section>
      </main>
    </AppShell>
  )
}
