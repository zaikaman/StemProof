import { useId } from 'react'
import { IconArrowRight, IconShieldCheck } from '@stemproof/ui'
import { pressRecordUrl } from '@stemproof/ui/record'
import { StatusWord } from './Findings'
import { amount, matchedTransfers } from './Payments'
import type { Review, Check, Status } from './types'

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
            ? `We split ${amount(total.toString())} in test funds on Stellar testnet.`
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

function checkStatus(review: Review, check: Check): Status {
  const checks = review.report.findings.filter((f) => f.check === check)
  if (checks.some((f) => f.status === 'fail')) return 'fail'
  return checks.length && checks.every((f) => f.status === 'pass') ? 'pass' : 'unknown'
}

const rows = [
  ['audio', 'Audio'],
  ['signatures', 'Signatures'],
  ['settlement', 'Payments'],
  ['scope', 'Campaign & rights'],
] as const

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
          <th scope="col">Campaign {campaign}</th>
          {masters.map((review, i) => (
            <th scope="col" key={i}>
              <div className="demo-master">
                <DemoRecord side={i ? 'B' : 'A'} />
                <div>
                  <strong>Master {i ? 'B' : 'A'}</strong>
                  <StatusWord status={review.report.overall} />
                </div>
              </div>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([check, label]) => (
          <tr key={check}>
            <td>{label}</td>
            {masters.map((review, i) => (
              <td key={i}>
                <StatusWord status={checkStatus(review, check)} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>Stellar testnet</td>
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
