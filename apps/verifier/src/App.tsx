import { useState } from 'react'
import { Fingerprint } from '@stemproof/ui'
import { useSession, type Selection } from './session'
import { TrustInputs } from './TrustInputs'
import { ReviewInput } from './ReviewInput'
import { Compare } from './Compare'
import { Findings, StatusWord } from './Findings'
import { Payments } from './Payments'
import { Agreements } from './Agreements'
import { ReportActions } from './ReportActions'
import { disclaimer } from './report/model'
import { fontLicenses } from './report/fonts'
import { Sleeve, usePlayer } from './Player'
import type { Slot } from './files'
import type { Result } from './worker'

function completed(session: Selection, slot: Slot) {
  const state = session.reviews[slot]
  return state && 'result' in state ? state.result : undefined
}
function ReviewPanel({ session, slot, result }: { session: Selection; slot: Slot; result: Result }) {
  const { report } = result
  const c = report.context
  return <article data-testid={'review-' + slot}>
    <h2>Master {slot.toUpperCase()} <StatusWord status={report.overall}/></h2>
    <p><bdi>{session.files[`wav-${slot}`]?.name}</bdi></p>
    {c.editionDigest && <p>Edition <Fingerprint label="Edition digest" value={c.editionDigest}/></p>}
    {c.backupUsed && <p>Backup used. Identical stripped audio cannot identify the original purchase.</p>}
    <ReportActions review={result} slot={slot} run={session.run}/>
    <Findings report={report}/>
    <Payments review={result}/>
    <Agreements review={result}/>
  </article>
}

function SessionCover({ session, result, slot, select }: {
  session: Selection; result: Result | undefined; slot: Slot; select: (slot: Slot) => void
}) {
  const [reverse, flip] = useState(false)
  const player = usePlayer(result)
  const file = session.files[`wav-${slot}`]
  const title = file?.name.replace(/\.wav$/i, '') || file?.name
  const both = completed(session, 'a') && completed(session, 'b')
  const reasons = result?.report.findings.filter(f => f.status !== 'pass').map(f => f.reason) ?? []
  return <>
    <header>
      <a className="logo" href="#home" aria-label="StemProof home">
        <svg viewBox="0 0 48 38" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden>
          <g transform="skewX(-20) translate(7 0)">{[13,19,25,31].map(cx => <ellipse key={cx} cx={cx} cy="19" rx="10" ry="16"/>)}</g>
        </svg>StemProof
      </a>
      <nav>
        <span className="offline">Offline</span>
        {result?.manifest && <>
          <button aria-pressed={!reverse} onClick={() => flip(false)}>Listen</button>
          <button aria-pressed={reverse} onClick={() => flip(true)}>License &amp; splits</button>
        </>}
        {Object.keys(session.files).length > 0 && <button onClick={() => session.select()}>Reset</button>}
      </nav>
    </header>
    <main>
      <div className="info">
        {both && <div className="flex gap-4">{(['a','b'] as const).map(s =>
          <button key={s} className="switch" aria-pressed={slot === s} onClick={() => select(s)}>Master {s.toUpperCase()}</button>
        )}</div>}
        <h1>{result && file ? <bdi>{title?.toLowerCase() === slot ? 'Master ' + slot.toUpperCase() : title}</bdi> : 'Review a mix'}</h1>
        {result && <div className="decision">
          <StatusWord status={result.report.overall}/>
          {reasons.includes('CAMPAIGN_MISMATCH') ? 'Different campaign' :
            reasons.includes('NO_BRIEF') ? 'Add your campaign brief' :
            reasons.includes('NO_POLICY') ? 'Supply your policy and validator set' :
            reasons.length ? 'Check findings below' : 'Matches your brief'}
        </div>}
        {result && reverse && <Payments review={result}/>}
        {result && !reverse && <div className="tracks">{player.tracks}</div>}
        {!result && <TrustInputs session={session}/>}
        <div className="masters">
          <ReviewInput slot="a" session={session}/>
          <ReviewInput slot="b" session={session}/>
        </div>
      </div>
      <Sleeve player={player} result={result} reverse={reverse}/>
    </main>
    {player.controls}
    {result && <TrustInputs session={session}/>}
  </>
}

export function App() {
  const session = useSession()
  const a = completed(session, 'a'), b = completed(session, 'b')
  const [active, setActive] = useState<Slot>('a')
  const slot = a && b ? active : b ? 'b' : 'a'
  const result = slot === 'a' ? a : b
  return <div className="viewer">
    <SessionCover key={slot + !!result} session={session} slot={slot} select={setActive} result={result}/>
    {a && b && <Compare a={a} b={b}/>}
    <div className="reports">
      {a && <ReviewPanel key={'a' + session.run.current} session={session} slot="a" result={a}/>}
      {b && <ReviewPanel key={'b' + session.run.current} session={session} slot="b" result={b}/>}
    </div>
    <footer>
      <p>Files stay in this window. Use your own brief, policy and validator set. Confirm the deployment and roster separately. The sleeve is illustrative. Demo accounts are team controlled on Stellar testnet.</p>
      <p>{disclaimer}</p>
      <details><summary>Font licenses</summary><pre>{fontLicenses}</pre></details>
    </footer>
  </div>
}

