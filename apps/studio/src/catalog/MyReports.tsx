import { useState } from 'react'
import { Pagination, StatusBadge, usePagination } from '@stemproof/ui'
import { CATALOG as ARRANGEMENT, TESTNET } from '../../../../packages/stellar/src/deployment'
import { authorize, enc, hex, request } from './api'
import { useWallet } from '../wallet/WalletContext'
import '../dashboard/dashboard.css'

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
  const reportsPage = usePagination(rows ?? [], {
    defaultPageSize: 10,
    resetKey: queue ? 'queue' : 'mine',
  })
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
      const proof = await authorize(wallet, action, resource, {
        api: base,
        deployment: multi ? ARRANGEMENT : TESTNET,
      })
      if (id) {
        await request(
          'reports/' + id + '/close',
          enc({ ...proof, wallet: wallet.account, resolution, internal }),
          'POST',
          base,
        )
        show((prev) => prev?.filter((r) => r.id !== id))
        return
      }
      if (privateQueue) {
        const result = await request<Case[]>(
          'reports/queue',
          enc({ ...proof, wallet: wallet.account }),
          'POST',
          base,
        )
        review(true)
        show(result)
        return
      }
      const result = await request<{ operator: boolean; reports: Case[] }>(
        'reports',
        enc({ ...proof, wallet: wallet.account }),
        'POST',
        base,
      )
      allow(result.operator)
      review(false)
      show(result.reports)
    } catch {
      fail('Could not update reports. Check wallet access and retry.')
    } finally {
      set(false)
    }
  }
  if (!wallet) return null
  return (
    <details className="md-reports">
      <summary>My reports</summary>
      <div className="md-reports-body">
        <div className="md-reports-actions">
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => load()}>
            Load my reports with wallet
          </button>
          {operator && (
            <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => load(true)}>
              Review private queue
            </button>
          )}
        </div>
        {error && <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>{error}</p>}
        {rows && (
          <h3>
            {queue ? 'Private queue' : 'My submissions'} · {rows.length}
          </h3>
        )}
        {reportsPage.items.map((row) => (
          <section className="md-report-card" key={row.id}>
            <div className="md-report-head">
              <strong>{row.title}</strong>
              <StatusBadge tone={row.reviewed_at ? 'pass' : 'warn'}>
                {row.reviewed_at ? 'Reviewed' : 'Open'}
              </StatusBadge>
            </div>
            <p className="sp-mono">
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
                <button disabled={busy} className="fc-btn fc-btn-primary fc-btn-sm">
                  Sign and close report
                </button>
              </form>
            )}
          </section>
        ))}
        <Pagination
          compact
          page={reportsPage.page}
          pageSize={reportsPage.pageSize}
          totalItems={reportsPage.totalItems}
          onPageChange={reportsPage.setPage}
          pageSizeOptions={[10, 25]}
          onPageSizeChange={reportsPage.setPageSize}
          label="Reports pagination"
          itemLabel={['report', 'reports']}
        />
      </div>
    </details>
  )
}
