import { useState } from 'react'
import { Fingerprint, IconChevronDown, SleevePrint, StatusBadge } from '@stemproof/ui'
import { date } from './files'
import { amount } from './Payments'
import { permissions } from './report/model'
import type { Review } from './types'

type DiffRow = { label: string; left: string; right: string; kind: 'id' | 'date' | 'xlm' | 'text' }

function DiffValue({ kind, value, label }: { kind: DiffRow['kind']; value: string; label: string }) {
  if (kind === 'id') return <Fingerprint label={label} value={value} />
  if (kind === 'date') return <span>{date(value)}</span>
  if (kind === 'xlm') return <span className="numeric">{amount(value)}</span>
  return <span className="numeric">{value}</span>
}

export function Compare({ a, b }: { a: Review; b: Review }) {
  const first = a.report.context.masterDigest
  const second = b.report.context.masterDigest
  const conflicts: DiffRow[] = []

  function compare(label: string, x?: string | null, y?: string | null, kind: DiffRow['kind'] = 'id') {
    if (x && y && x !== y) conflicts.push({ label, left: x, right: y, kind })
  }

  const x = a.manifest
  const y = b.manifest
  compare('PCM digest', first, second, 'id')
  compare('Edition', a.report.context.editionDigest, b.report.context.editionDigest, 'id')
  compare('Order', a.report.context.orderDigest, b.report.context.orderDigest, 'id')
  compare('Transaction', x?.edition.transactionHash, y?.edition.transactionHash, 'id')
  compare('Editor', x?.edition.editor, y?.edition.editor, 'id')
  compare('Recipe', x?.edition.recipe, y?.edition.recipe, 'id')

  const part = ['Drums', 'Bass', 'Keys']
  if (x && y) {
    x.privateTerms.forEach((grant, i) => {
      const other = y.privateTerms[i]!
      compare(`${part[i]} · Campaign`, grant.campaignId, other.campaignId, 'id')
      compare(`${part[i]} · Recipient`, grant.recipientId, other.recipientId, 'id')
      compare(`${part[i]} · Use code`, String(grant.useCode), String(other.useCode), 'text')
      compare(`${part[i]} · Valid from`, grant.validFrom, other.validFrom, 'date')
      compare(`${part[i]} · Valid until`, grant.validUntil, other.validUntil, 'date')
      if (grant.flags !== other.flags) {
        compare(`${part[i]} · Permissions`, permissions(grant.flags), permissions(other.flags), 'text')
      }
      compare(`${part[i]} · Editor`, grant.editor, other.editor, 'id')

      const one = x.purchase.items[i]!
      const two = y.purchase.items[i]!
      compare(`${part[i]} · Musician`, one.musician, two.musician, 'id')
      compare(`${part[i]} · Source`, one.source, two.source, 'id')
      compare(`${part[i]} · Terms digest`, one.terms, two.terms, 'id')
      compare(`${part[i]} · Price`, one.price, two.price, 'xlm')
      compare(`${part[i]} · Payee`, one.payee, two.payee, 'id')
    })
  }

  const [open, setOpen] = useState(false)
  const identical = Boolean(first && second && first === second)
  const headline = !first || !second ? 'Audio comparison unavailable' : identical ? 'Identical audio' : 'Different audio'

  return (
    <section className="compare" aria-label="Master comparison">
      <div className="compare-head">
        <div className="flex items-center gap-3 flex-wrap">
          {first && second && (
            <span className="compare-sleeves">
              <SleevePrint id={first} />
              <SleevePrint id={second} />
            </span>
          )}
          <h3>{headline}</h3>
          <StatusBadge tone={!first || !second ? 'unknown' : identical ? 'pass' : 'info'}>
            {!first || !second ? 'Incomplete' : identical ? 'Bit-identical PCM' : 'Distinct PCM'}
          </StatusBadge>
        </div>
        {conflicts.length > 0 && (
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            Show differences ({conflicts.length})
            <IconChevronDown size={14} />
          </button>
        )}
      </div>
      {conflicts.length > 0 && open && (
        <div className="sp-card mt-3">
          <div className="overflow-x-auto">
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Master A</th>
                  <th>Master B</th>
                </tr>
              </thead>
              <tbody>
                {conflicts.map((row) => (
                  <tr key={row.label}>
                    <th>{row.label}</th>
                    <td>
                      <DiffValue kind={row.kind} value={row.left} label={row.label + ' A'} />
                    </td>
                    <td>
                      <DiffValue kind={row.kind} value={row.right} label={row.label + ' B'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
