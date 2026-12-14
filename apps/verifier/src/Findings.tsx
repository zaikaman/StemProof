import { Fragment } from 'react'
import type { Check, Finding, Report, Status } from './types'

const names = { structure: 'Structure', audio: 'Audio', recognition: 'Signer recognition',
  signatures: 'Signatures', scope: 'Campaign & rights', settlement: 'Settlement' }
const actions = {
  structure: 'Ask for the original WAV and matching evidence.',
  audio: 'Request an unaltered copy from the editor.',
  recognition: 'Confirm the key, role and payout with the signer using a separate channel.',
  signatures: 'Obtain the original signed agreement and edition.',
  scope: 'Compare the brief with the signed grants. Request permission for any missing rights.',
  settlement: 'Check the dated policy and validators independently. Ask for a complete receipt.',
}

export function StatusWord({ status }: { status: Status }) {
  return <strong className={'verdict ' + status}>
    {{ pass: '✓ Pass', fail: '× Fail', unknown: '? Unknown' }[status]}
  </strong>
}
function value(item: unknown) {
  if (item == null) return 'Unavailable'
  return typeof item === 'string' ? item : JSON.stringify(item)
}
function Row({ finding: f }: { finding: Finding }) {
  return <li>
    <div className="flex flex-wrap gap-3"><b>{f.target}</b><StatusWord status={f.status}/>
      <code>{f.reason}</code></div>
    <p>{f.detail}</p>
    {(f.expected != null || f.actual != null) && <dl className="values">
      <dt>Expected</dt><dd>{value(f.expected)}</dd>
      <dt>Actual</dt><dd>{value(f.actual)}</dd>
    </dl>}
  </li>
}
export function Findings({ report }: { report: Report }) {
  return <div className="checks">
    {(Object.keys(names) as Check[]).map(check => {
      const rows = report.findings.filter(f => f.check === check)
      const status = rows.some(f => f.status === 'fail') ? 'fail'
        : rows.length && rows.every(f => f.status === 'pass') ? 'pass' : 'unknown'
      return <Fragment key={check}>
        <details open={status !== 'pass'}>
          <summary>{names[check]}<StatusWord status={status}/></summary>
          {status !== 'pass' && <p>{actions[check]}</p>}
          <ul>{rows.map((f, i) => <Row key={i} finding={f}/>)}</ul>
        </details>
      </Fragment>
    })}
  </div>
}
