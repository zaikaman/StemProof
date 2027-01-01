import { useId } from 'react'
import { IconArrowRight, IconShieldCheck } from '@stemproof/ui'
import { pressRecordUrl } from '@stemproof/ui/record'
import { StatusWord } from './Findings'
import { amount, matchedTransfers } from './Payments'
import type { Review, Check, Finding, Status } from './types'

export function DemoRecord({ side }: { side: string }) {
  const rim = useId()
  return (
    <span className="demo-disc" aria-hidden="true">
      <img src={pressRecordUrl()} alt="" draggable={false} />
      <svg viewBox="0 0 200 200">
        <path id={rim} d="M100 100 m-83 0 a83 83 0 1 1 166 0 a83 83 0 1 1 -166 0" fill="none" />
        <circle cx="100" cy="100" r="94" fill="none" stroke="currentColor" />
        <text fontSize="11" fontWeight="600">
          <textPath href={'#' + rim} textLength="520">
            STEMPROOF RECORDINGS • STEREO • MASTER {side} • STEMPROOF RECORDINGS • STEREO • MASTER {side} •
          </textPath>
        </text>
        <text x="100" y="150" textAnchor="middle" fontSize="144" fontWeight="680">
          {side}
        </text>
        <circle cx="100" cy="100" r="8" fill="#101817" stroke="#efefeb" strokeWidth="2" />
      </svg>
    </span>
  )
}

export function ReceiptSummary({ review, side, open }: { review: Review; side: string; open: () => void }) {
  const transfers = matchedTransfers(review)
  const total = transfers?.reduce((sum, t) => sum + BigInt(t.stroops), 0n)
  return (
    <div className="demo-receipt">
      {transfers && <IconShieldCheck size={24} />}
      <div>
        <strong>{transfers ? `One purchase, ${transfers.length} payouts` : 'Payment unverified'}</strong>
        <p>
          {total != null
            ? `Saved receipt for ${amount(total.toString())} on Stellar testnet. No funds move during replay.`
            : 'Check the payment details for Master ' + side + '.'}
        </p>
      </div>
      <button type="button" className="demo-link" onClick={open}>
        View receipt <span className="sr-only">for Master {side}</span>
        <IconArrowRight size={15} />
      </button>
    </div>
  )
}

const reasonLabels = new Map<string, string>([
  ['CAMPAIGN_MISMATCH', 'Wrong campaign'],
  ['RECIPIENT_MISMATCH', 'Wrong recipient'],
  ['OUT_OF_SCOPE', 'Outside license dates'],
  ['USE_MISMATCH', 'Different use'],
  ['NO_BRIEF', 'Missing brief'],
  ['REVIEW_TERMS', 'Manual review required'],
  ['PCM_MISMATCH', 'Audio changed'],
  ['MASTER_MISMATCH', 'Audio changed'],
  ['SOURCE_MISMATCH', 'Source changed'],
  ['BAD_RECIPE', 'Invalid edit recipe'],
  ['ARRANGEMENT_MISMATCH', 'Arrangement changed'],
  ['PROOF_INCOMPLETE', 'Missing proof'],
  ['EVIDENCE_MISSING', 'Missing evidence'],
  ['NO_POLICY', 'Missing policy'],
  ['NO_VALIDATORS', 'Missing validators'],
  ['NO_COVERAGE', 'No ledger coverage'],
  ['INVALID_PROOF', 'Invalid proof'],
  ['WRONG_ORDER', 'Wrong order'],
  ['PAYOUT_MISMATCH', 'Payout mismatch'],
  ['TERMS_CHANGED', 'Terms changed'],
  ['BAD_GRANT', 'Invalid grant'],
  ['BAD_EDITION_SIGNATURE', 'Invalid signature'],
  ['UNKNOWN_SIGNER', 'Unknown signer'],
  ['PERMISSION_DENIED', 'Permission denied'],
  ['UNSUPPORTED_VERSION', 'Unsupported version'],
  ['BACKUP_CONFLICT', 'Backup conflict'],
  ['UNAVAILABLE', 'Evidence unavailable'],
])

function reasonText(findings: Finding[], status: Status) {
  if (status === 'pass') return undefined
  const labels = new Set<string>()
  for (const finding of findings) {
    if (finding.status !== status) continue
    const label = reasonLabels.get(finding.reason)
    if (label) labels.add(label)
  }
  return labels.size ? Array.from(labels).join(' · ') : undefined
}

function checkStatus(review: Review, check: Check): Status {
  const checks = review.report.findings.filter((f) => f.check === check)
  if (checks.some((f) => f.status === 'fail')) return 'fail'
  return checks.length && checks.every((f) => f.status === 'pass') ? 'pass' : 'unknown'
}

function checkReason(review: Review, check: Check, status: Status) {
  return reasonText(
    review.report.findings.filter((f) => f.check === check),
    status,
  )
}

const rows = [
  ['audio', 'Audio'],
  ['signatures', 'Signatures'],
  ['settlement', 'Payments'],
  ['scope', 'Campaign & rights'],
] as const

const rowChecks = new Set<Check>(rows.map(([check]) => check))

function headerReason(review: Review) {
  const overall = review.report.overall
  if (overall === 'pass') return undefined
  const rowHasReason = rows.some(([check]) => Boolean(checkReason(review, check, checkStatus(review, check))))
  if (rowHasReason) return undefined
  return reasonText(
    review.report.findings.filter((f) => !rowChecks.has(f.check)),
    overall,
  )
}

export function DemoChecks({
  left,
  right,
  campaign,
  open,
}: {
  left: Review
  right: Review
  campaign: string
  open: (side: 'a' | 'b') => void
}) {
  const masters = [left, right]
  return (
    <table className="sp-table demo-checks">
      <thead>
        <tr>
          <th scope="col">{campaign}</th>
          {masters.map((review, i) => {
            const reason = headerReason(review)
            return (
              <th scope="col" key={i}>
                <div className="demo-master">
                  <DemoRecord side={i ? 'B' : 'A'} />
                  <div>
                    <strong>Master {i ? 'B' : 'A'}</strong>
                    <div className="demo-check-cell">
                      <StatusWord status={review.report.overall} />
                      {reason && <span className="demo-reason">{reason}</span>}
                    </div>
                  </div>
                </div>
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map(([check, label]) => (
          <tr key={check} data-check={check}>
            <td>{label}</td>
            {masters.map((review, i) => {
              const status = checkStatus(review, check)
              const reason = checkReason(review, check, status)
              return (
                <td key={i}>
                  <div className="demo-check-cell">
                    <StatusWord status={status} />
                    {reason && <span className="demo-reason">{reason}</span>}
                  </div>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>Testnet replay</td>
          {masters.map((_, i) => (
            <td key={i}>
              <button type="button" className="demo-link" onClick={() => open(i ? 'b' : 'a')}>
                Receipt <span className="sr-only">for Master {i ? 'B' : 'A'}</span>
                <IconArrowRight size={14} />
              </button>
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  )
}
