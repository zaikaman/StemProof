import { useContext, useEffect, useState } from 'react'
import { decision, reminder } from './reviewDecision'
import { amount, stems } from './Payments'
import { date } from './files'

import type { Review } from './types'


export function Decision({ review }: { review: Review }) {

  const [now, tick] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const refresh = () => tick(Date.now() / 1000)
    const timer = setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const { manifest, report } = review
  const state = decision(review)
  const c = report.context
  const paid =
    c.transfers?.length === 3 &&
    c.ledger != null &&
    c.txHash === manifest?.edition.transactionHash &&
    report.findings.some((f) => f.check === 'settlement' && f.status === 'pass') &&
    !report.findings.some((f) => f.check === 'settlement' && f.status !== 'pass')
  const expiry =
    state !== 'Needs review' &&
    manifest &&
    reminder(
      manifest.privateTerms.map((t) => Number(t.validUntil)),
      now,
    )
  const grants =
    state === 'Allowed' && manifest
      ? ([
          ['Release the finished mix', 1],
          ['Hand off sources to the named recipient', 2],
          ['Adjust instrument levels', 16],
          ['Create a shorter version', 64],
        ] as const)
      : []
  const limits = grants.map(([action, flag]) => ({
    action,
    missing: manifest!.privateTerms.flatMap((term, i) => (term.flags & flag ? [] : [stems[i]])),
  }))
  const restrictions = limits.filter((row) => row.missing.length)
  const issues = report.findings.filter((f) => f.status !== 'pass')
  return (
    <section className="my-3" aria-label="Delivery decision">
      <strong>
        {state} ·{' '}
        {state === 'Allowed'
          ? 'This edition for the use in the brief'
          : state === 'Blocked'
            ? 'This delivery falls outside the signed terms'
            : 'Check the evidence before delivery'}
      </strong>
      {paid && (
        <p>
          Original payment verified · Three payouts totaling{' '}
          {amount(c.transfers!.reduce((n, t) => n + BigInt(t.stroops), 0n).toString())} on Stellar Testnet
        </p>
      )}
      {expiry && (
        <p>
          {stems[expiry.slot]} ·{' '}
          {expiry.days
            ? 'License ends within ' + expiry.days + (expiry.days === 1 ? ' day' : ' days')
            : 'License expired'}{' '}
          · {date(String(expiry.end))}. The review uses the date in the brief.
        </p>
      )}
      {limits.length > 0 && (
        <ul className="mt-2 mb-2">
          {limits.map(({ action, missing }) => (
            <li key={action}>
              {action} ·{' '}
              {missing.length
                ? 'Missing permission from ' + missing.join(', ')
                : 'All three grants include this permission'}
            </li>
          ))}
        </ul>
      )}
      {state === 'Allowed' && (
        <p>
          Check each new edit in the editor. Keep original recordings and backups with the authorized
          recipient.
        </p>
      )}
    </section>
  )
}
