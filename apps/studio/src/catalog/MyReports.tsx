import { useState } from 'react'
import { authorize, enc, hex, request } from './api'
import { useWallet } from '../wallet/WalletContext'

type Case = {
  id: string
  stem_id: string
  title: string
  submitted_at: string
  reviewed_at?: string
  resolution?: string
  statement?: string
  reporter_wallet?: string
}
export function MyReports({ multi }: { multi: boolean }) {
  const { wallet } = useWallet()
  const [rows, show] = useState<Case[]>()
  const [operator, allow] = useState(false)
  const [queue, review] = useState(false)
  const [error, fail] = useState('')
  const [busy, set] = useState(false)
  const base = multi ? '/api/v3/' : '/api/v2/'
  async function load(privateQueue = false, id?: string, form?: FormData) {
    if (!wallet) return
    set(true)
    fail('')
    try {
      const action = id ? 'close_report' : privateQueue ? 'review_reports' : 'list_reports'
      const resolution = String(form?.get('resolution') ?? '').trim()
      const internal = String(form?.get('internal') ?? '').trim()
      const resource = id
        ? id + '/' + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc([resolution, internal]))))
        : wallet.account
      const proof = await authorize(wallet, action, resource)
      const result = await request(
        'reports' + (id ? '/' + id + '/close' : privateQueue ? '/queue' : ''),
        enc({ ...proof, wallet: wallet.account, ...(id ? { resolution, internal } : {}) }),
        'POST',
        base,
      )
      if (id) {
        show((prev) => prev?.filter((r) => r.id !== id))
        return
      }
      if (!privateQueue) allow(result.operator)
      review(privateQueue)
      show(privateQueue ? result : result.reports)
    } catch {
      fail('Could not update reports. Check wallet access and retry.')
    } finally {
      set(false)
    }
  }
  if (!wallet) return null
  return (
    <details className="fc-band" style={{ overflowWrap: 'anywhere' }}>
      <summary>My reports</summary>
      <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => load()}>
        Load my reports with wallet
      </button>
      {operator && (
        <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => load(true)}>
          Review private queue
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {rows && (
        <h3>
          {queue ? 'Private queue' : 'My submissions'} · {rows.length}
        </h3>
      )}
      {rows?.map((row) => (
        <section key={row.id}>
          <strong>
            {row.title} · {row.reviewed_at ? 'Reviewed' : 'Open'}
          </strong>
          <p>
            {row.submitted_at} · Reference {row.id} · Recording {row.stem_id}
          </p>
          {row.reviewed_at && (
            <p>
              {row.reviewed_at} · {row.resolution}
            </p>
          )}
          {queue && (
            <form
              className="sg-form"
              onSubmit={(e) => {
                e.preventDefault()
                void load(true, row.id, new FormData(e.currentTarget))
              }}
            >
              <p>
                {row.reporter_wallet} · {row.statement}
              </p>
              <label>
                Internal notes
                <input className="sp-input" name="internal" maxLength={1500} required />
              </label>
              <label>
                Outcome for reporter
                <input className="sp-input" name="resolution" maxLength={1500} required />
              </label>
              <label>
                <input type="checkbox" required /> I reviewed this report. Closing it leaves the listing unchanged.
              </label>
              <button disabled={busy} className="fc-btn fc-btn-primary">
                Sign and close report
              </button>
            </form>
          )}
        </section>
      ))}
    </details>
  )
}
