import { useEffect, useState } from 'react'
import { IconCheck, IconClock, IconInfo, IconShieldCheck, IconX, StatusBadge } from '@stemproof/ui'
import { decision, reminder } from './reviewDecision'
import { amount, stems } from './Payments'
import { StatusWord } from './Findings'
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
  const tone = state === 'Allowed' ? 'pass' : state === 'Blocked' ? 'fail' : 'unknown'
  const c = report.context
  const paid =
    c.transfers?.length === 3 &&
    c.ledger != null &&
    c.txHash === manifest?.edition.transactionHash &&
    report.findings.some((f) => f.check === 'settlement' && f.status === 'pass') &&
    !report.findings.some((f) => f.check === 'settlement' && f.status !== 'pass')
  const totalAmount = paid
    ? amount(c.transfers!.reduce((n, t) => n + BigInt(t.stroops), 0n).toString())
    : undefined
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
  const issues = report.findings.filter((f) => f.status !== 'pass')
  const groupedIssues: Array<{
    status: (typeof issues)[number]['status']
    reason: string
    detail: string
    targets: string[]
  }> = []
  for (const finding of issues) {
    const slotMatch = /^slot:(\d+)$/.exec(finding.target)
    const label = slotMatch ? (stems[Number(slotMatch[1])] ?? finding.target) : finding.target
    const existing = groupedIssues.find(
      (item) =>
        item.status === finding.status && item.reason === finding.reason && item.detail === finding.detail,
    )
    if (existing) {
      if (!existing.targets.includes(label)) existing.targets.push(label)
    } else {
      groupedIssues.push({
        status: finding.status,
        reason: finding.reason,
        detail: finding.detail,
        targets: label ? [label] : [],
      })
    }
  }

  return (
    <section className="decision-sheet" data-state={tone} aria-label="Delivery decision">
      <div className="decision-head">
        <div className="decision-headline">
          <StatusBadge tone={tone}>{state}</StatusBadge>
          <strong className="decision-title">
            {state === 'Allowed'
              ? 'This edition for the use in the brief'
              : state === 'Blocked'
                ? issues.some(f => f.check === 'edition') ? 'This edition does not meet the delivery specification' : 'This delivery falls outside the signed terms'
                : 'Check the evidence before delivery'}
          </strong>
        </div>
        {(paid || expiry) && (
          <div className="decision-meta">
            {paid && totalAmount && (
              <span className="decision-meta-pill">
                <IconShieldCheck size={14} />
                <span>Original payment verified</span>
                <span aria-hidden="true">·</span>
                <span className="numeric">{totalAmount}</span>
                <span aria-hidden="true">·</span>
                <span>Stellar Testnet</span>
              </span>
            )}
            {expiry && (
              <span className={'decision-meta-pill' + (expiry.days ? ' is-warn' : ' is-fail')}>
                <IconClock size={14} />
                <span>
                  {stems[expiry.slot]} ·{' '}
                  {expiry.days
                    ? 'Ends within ' + expiry.days + (expiry.days === 1 ? ' day' : ' days')
                    : 'License expired'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="numeric">{date(String(expiry.end))}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {limits.length > 0 && (
        <ul className="decision-grants">
          {limits.map(({ action, missing }) => {
            const ok = missing.length === 0
            return (
              <li key={action} className="decision-grant" data-allowed={ok}>
                <span className="decision-grant-mark" aria-hidden="true">
                  {ok ? <IconCheck size={14} /> : <IconX size={14} />}
                </span>
                <div className="decision-grant-copy">
                  <span className="decision-grant-name">{action}</span>
                  <span className="decision-grant-detail">
                    {ok ? 'All 3 musician grants' : 'Missing permission from ' + missing.join(', ')}
                  </span>
                </div>
                <span className={'decision-grant-tag ' + (ok ? 'is-pass' : 'is-fail')}>
                  {ok ? 'Included' : 'Restricted'}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {state !== 'Allowed' && groupedIssues.length > 0 && (
        <ul className="decision-issues">
          {groupedIssues.slice(0, 4).map((issue) => (
            <li key={issue.status + ':' + issue.reason + ':' + issue.detail} className="decision-issue">
              <StatusWord status={issue.status} />
              <div className="decision-issue-copy">
                <span className="decision-issue-reason">
                  <span className="numeric">{issue.reason}</span>
                  {issue.targets.length > 0 && <span> · {issue.targets.join(', ')}</span>}
                </span>
                <span className="decision-issue-detail">{issue.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {state === 'Allowed' && (
        <div className="decision-foot">
          <IconInfo size={15} />
          <p>
            Check each new edit in the editor. Keep original recordings and backups with the authorized
            recipient.
          </p>
        </div>
      )}
    </section>
  )
}
