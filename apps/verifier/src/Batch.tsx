import { useEffect, useState } from 'react'
import { IconFolder } from '@stemproof/ui'
import { read, type Inputs } from './files'
import { verify } from './session'
import Worker from './worker?worker&inline'
import type { Check, Report } from './types'

function verdict(report: Report) {
  const reasons = report.findings.filter((f) => f.status !== 'pass').map((f) => f.reason)
  if (report.overall === 'pass') return 'Eligible for this brief'
  if (reasons.includes('EVIDENCE_MISSING')) return 'Add the matching private backup'
  if (report.findings.some((f) => f.check === 'audio' && f.status === 'fail'))
    return 'Audio mismatch. Request the original master.'
  if (reasons.includes('CAMPAIGN_MISMATCH')) return 'Wrong campaign. Request the correct edition.'
  if (reasons.includes('RECIPIENT_MISMATCH')) return 'Wrong client. Request the correct edition.'
  if (reasons.includes('OUT_OF_SCOPE')) return 'Outside license dates. Check the intended use.'
  return 'Open this file individually to inspect the failed or missing checks.'
}
function status(report: Report | undefined, key: Check) {
  const rows = report?.findings.filter((f) => f.check === key) ?? []
  return rows.some((f) => f.status === 'fail')
    ? 'Fail'
    : rows.length && rows.every((f) => f.status === 'pass')
      ? 'Pass'
      : 'Unknown'
}
type Row = { name: string; report?: Report; message: string }
const path = (f: File) => f.webkitRelativePath || f.name
export function Batch({ files }: { files: Inputs }) {
  const [selection, choose] = useState<File[]>([])
  const [rows, show] = useState<Row[]>([])
  const [error, fail] = useState('')
  const { brief, policy, validators } = files
  const ready = brief && policy && validators
  const masters = selection.filter((f) => /\.wav$/i.test(f.name))
  useEffect(() => {
    show([])
    fail('')
    if (!selection.length || !brief || !policy || !validators) return
    const controller = new AbortController()
    const { signal } = controller
    let entry: { worker: Worker; initialized: boolean } | undefined
    function drop() {
      entry?.worker.terminate()
      entry = undefined
    }
    const get = () => (entry ??= { worker: new Worker(), initialized: false })
    async function run() {
      const trust = {
        brief: await read(brief!, 'brief', signal),
        policy: await read(policy!, 'policy', signal),
        validators: await read(validators!, 'validators', signal),
      }
      for (const f of masters) {
        const name = path(f)
        const pairs = selection.filter(
          (b) => path(b).toLowerCase() === name.toLowerCase().replace(/\.wav$/, '.stpf'),
        )
        let row: Row
        try {
          if (pairs.length > 1) throw Error('Select just one matching backup.')
          const wav = await read(f, 'wav', signal)
          const backup = pairs[0] ? await read(pairs[0], 'backup', signal) : undefined
          const { report } = await verify({ wav, backup, ...trust }, signal, get, drop)
          row = { name, report, message: verdict(report) }
        } catch (e) {
          row = { name, message: e instanceof Error ? e.message : 'Cannot read file.' }
        }
        if (signal.aborted) return
        show((old) => [...old, row])
      }
    }
    void run()
      .catch(() => {
        if (!signal.aborted) fail('Check the independent brief and trust files.')
      })
      .finally(drop)
    return () => {
      controller.abort()
      drop()
    }
  }, [selection, brief, policy, validators])
  function pick(input: HTMLInputElement) {
    choose(Array.from(input.files ?? []).filter((f) => /\.(wav|stpf)$/i.test(f.name)))
    input.value = ''
  }
  return (
    <details className="batch-check">
      <summary>
        <IconFolder size={16} />
        Check a folder of masters
      </summary>
      <div>
        <p>
          Use the independent brief and trusted settings above. Pair each WAV with a same-name .stpf backup when
          needed. Checks run locally.
        </p>
        <div className="batch-actions">
          <label className="fc-btn fc-btn-secondary fc-btn-sm">
            Choose folder
            <input
              type="file"
              multiple
              ref={(n) => {
                n?.setAttribute('webkitdirectory', '')
              }}
              onChange={(e) => pick(e.target)}
            />
          </label>
          <label className="fc-btn fc-btn-secondary fc-btn-sm">
            Choose files
            <input type="file" multiple accept=".wav,.stpf" onChange={(e) => pick(e.target)} />
          </label>
          {!!selection.length && (
            <button className="fc-btn fc-btn-ghost fc-btn-sm" onClick={() => choose([])}>
              Clear
            </button>
          )}
        </div>
        <p role="status">
          {error ||
            (!ready
              ? 'Add brief, policy and validators to start.'
              : !masters.length
                ? 'Select WAV files to compare.'
                : rows.length +
                  ' of ' +
                  masters.length +
                  ' checked · ' +
                  rows.filter((r) => r.report?.overall === 'pass').length +
                  ' eligible')}
        </p>
        {rows.map((r, i) => (
          <article key={i}>
            <strong>{r.name}</strong>
            <span>Audio · {status(r.report, 'audio')}</span>
            <span>Payment · {status(r.report, 'settlement')}</span>
            <span>Scope · {status(r.report, 'scope')}</span>
            <b data-pass={r.report?.overall === 'pass'}>{r.message}</b>
          </article>
        ))}
      </div>
    </details>
  )
}
