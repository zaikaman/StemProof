// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DemoChecks } from './DemoChecks'
import type { Check, Finding, Review, Status } from './types'

vi.mock('@stemproof/ui/record', () => ({ pressRecordUrl: () => 'data:image/png;base64,' }))

function makeFinding(check: Check, status: Status, reason: string): Finding {
  return { check, target: 'package', status, reason, detail: reason, expected: null, actual: null }
}

function makeReview(overall: Status, findings: Finding[]): Review {
  return {
    report: {
      schema: 'stemproof/review/1',
      overall,
      context: {
        campaignId: null,
        recipientId: null,
        useCode: null,
        useAt: null,
        policyId: null,
        policyHash: null,
        policyDate: null,
        editionDigest: null,
        masterDigest: null,
        orderDigest: null,
        txHash: null,
        networkId: null,
        ledger: null,
        purchasedAt: null,
        transfers: null,
        backupUsed: false,
      },
      findings,
    },
    manifest: null,
  }
}

afterEach(cleanup)

describe('DemoChecks', () => {
  it('uses the campaign name from the brief and distinguishes wrong campaign, changed audio and missing proof', () => {
    const left = makeReview('fail', [
      makeFinding('audio', 'fail', 'PCM_MISMATCH'),
      makeFinding('signatures', 'pass', 'EDITION_VALID'),
      makeFinding('settlement', 'unknown', 'PROOF_INCOMPLETE'),
      makeFinding('scope', 'fail', 'CAMPAIGN_MISMATCH'),
    ])
    const right = makeReview('pass', [
      makeFinding('audio', 'pass', 'PCM_MATCH'),
      makeFinding('signatures', 'pass', 'EDITION_VALID'),
      makeFinding('settlement', 'pass', 'TRANSFERS_MATCH'),
      makeFinding('scope', 'pass', 'SCOPE_MATCH'),
    ])

    render(<DemoChecks left={left} right={right} campaign="Northstar Spring" open={() => {}} />)

    expect(screen.getByRole('columnheader', { name: 'Northstar Spring' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: /Master A/ })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: /Master B/ })).toBeTruthy()

    const audioRow = screen.getByRole('row', { name: /^Audio\b/ })
    expect(within(audioRow).getByText('Audio changed')).toBeTruthy()
    expect(within(audioRow).queryByText('Wrong campaign')).toBeNull()

    const paymentsRow = screen.getByRole('row', { name: /^Payments\b/ })
    expect(within(paymentsRow).getByText('Missing proof')).toBeTruthy()

    const scopeRow = screen.getByRole('row', { name: /^Campaign & rights\b/ })
    expect(within(scopeRow).getByText('Wrong campaign')).toBeTruthy()
  })

  it('shows missing evidence on the header when structure is unknown without inventing row reasons', () => {
    const left = makeReview('unknown', [makeFinding('structure', 'unknown', 'EVIDENCE_MISSING')])
    const right = makeReview('fail', [makeFinding('scope', 'fail', 'UNRECOGNIZED_CODE')])

    render(<DemoChecks left={left} right={right} campaign="Northstar Winter" open={() => {}} />)

    const masterAHeader = screen.getByRole('columnheader', { name: /Master A/ })
    expect(within(masterAHeader).getByText('Missing evidence')).toBeTruthy()

    const masterBHeader = screen.getByRole('columnheader', { name: /Master B/ })
    expect(masterBHeader.querySelector('.demo-reason')).toBeNull()

    // No unsupported reason is fabricated for rows without matching supported findings.
    expect(screen.getAllByText('Missing evidence')).toHaveLength(1)
    expect(screen.queryByText('UNRECOGNIZED_CODE')).toBeNull()
    expect(screen.getAllByRole('row').slice(1, 5).every((row) => row.querySelector('.demo-reason') === null)).toBe(true)
  })
})
