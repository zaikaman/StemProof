import type { ClientSession, Receipt } from '@stemproof/ui'
import { describe, expect, test } from 'vitest'
import {
  decisionRefFromReceipt,
  isAbortError,
  isOwnDecision,
  latestDecision,
  reconcileDecision,
} from './clientReviewSync'

function receipt(overrides: {
  decisionId: string
  requestId: string
  decision: 'approved' | 'changes_requested'
  versionId: string
  authorName: string
  decidedAt: string
  note?: string
}): Receipt {
  return {
    schema: 'stemproof/decision/1',
    decisionId: overrides.decisionId,
    decidedAt: overrides.decidedAt,
    keyId: 'a'.repeat(64),
    serviceSignature: 'b'.repeat(128),
    browserSignature: 'c'.repeat(128),
    event: {
      reviewId: '11111111-1111-4111-8111-111111111111',
      versionId: overrides.versionId,
      versionNumber: 1,
      label: 'Soft bass',
      previewHash: 'd'.repeat(64),
      campaignLabel: 'Launch',
      campaignId: null,
      editionDigest: null,
      orderDigest: null,
      requestId: overrides.requestId,
      authorName: overrides.authorName,
      note: overrides.note ?? '',
      decision: overrides.decision,
      browserKey: 'e'.repeat(64),
    },
  }
}

function session(decisions: Receipt[], status: ClientSession['status'] = 'pending'): ClientSession {
  const latest = decisions.at(-1)
  return {
    projectTitle: 'Night Drive',
    campaignLabel: 'Launch',
    expiresAt: '2026-12-28T00:00:00.000Z',
    status: latest ? latest.event.decision : status,
    decidedAt: latest?.decidedAt ?? null,
    decisionVersionId: latest?.event.versionId ?? null,
    decisionAuthor: latest?.event.authorName ?? null,
    decisionNote: latest?.event.note ?? null,
    deliveryVersionId: null,
    deliverableAllowed: false,
    orderDigest: null,
    txHash: null,
    briefJson: null,
    reviewKitJson: null,
    versions: [
      { id: 'v1', label: 'Soft bass', notes: '', durationSeconds: 10, versionNumber: 1 },
      { id: 'v2', label: 'Full mix', notes: '', durationSeconds: 10, versionNumber: 2 },
    ],
    decisions: decisions.map(r => ({
      receipt: r,
      status: r.event.decision,
      versionId: r.event.versionId,
      decidedAt: r.decidedAt,
      authorName: r.event.authorName,
      note: r.event.note,
      previewHash: r.event.previewHash,
    })),
    comments: [],
    commentCount: 0,
  }
}

describe('clientReviewSync', () => {
  test('returns null on initial load and for pending sessions', () => {
    const empty = session([])
    expect(latestDecision(empty)).toBeUndefined()
    expect(
      reconcileDecision({ next: empty, ownDecision: null, ownIds: new Set(), dismissedKey: null }),
    ).toBeNull()

    const first = receipt({
      decisionId: 'd1',
      requestId: 'r1',
      decision: 'approved',
      versionId: 'v1',
      authorName: 'Alex',
      decidedAt: '2026-12-21T00:00:00.000Z',
    })
    expect(
      reconcileDecision({ next: session([first]), ownDecision: null, ownIds: new Set(), dismissedKey: null }),
    ).toBeNull()
  })

  test('reports superseded when another decision replaces the reviewer decision, even with the same author name', () => {
    const mine = receipt({
      decisionId: 'd1',
      requestId: 'r1',
      decision: 'approved',
      versionId: 'v2',
      authorName: 'Alex',
      decidedAt: '2026-12-21T00:01:00.000Z',
    })
    const theirs = receipt({
      decisionId: 'd2',
      requestId: 'r2',
      decision: 'changes_requested',
      versionId: 'v1',
      authorName: 'Alex',
      decidedAt: '2026-12-21T00:02:00.000Z',
      note: 'Trim the intro',
    })
    const ownRef = decisionRefFromReceipt(mine)
    const ownIds = new Set([ownRef.key, ownRef.requestId!])
    const notice = reconcileDecision({
      previous: session([mine]),
      next: session([mine, theirs]),
      ownDecision: ownRef,
      ownIds,
      dismissedKey: null,
    })
    expect(notice?.kind).toBe('superseded')
    expect(notice?.key).toBe('d2')
    expect(notice?.current.status).toBe('changes_requested')
    expect(notice?.current.note).toBe('Trim the intro')
    expect(notice?.previous?.decisionId).toBe('d1')
  })

  test('does not alert when the latest decision is the reviewer own decision', () => {
    const mine = receipt({
      decisionId: 'd1',
      requestId: 'r1',
      decision: 'approved',
      versionId: 'v2',
      authorName: 'Alex',
      decidedAt: '2026-12-21T00:01:00.000Z',
    })
    const ownRef = decisionRefFromReceipt(mine)
    const ownIds = new Set([ownRef.key, ownRef.requestId!])
    expect(isOwnDecision(ownRef, ownIds)).toBe(true)
    expect(
      reconcileDecision({
        previous: session([]),
        next: session([mine]),
        ownDecision: ownRef,
        ownIds,
        dismissedKey: null,
      }),
    ).toBeNull()
  })

  test('reports updated when another reviewer decides without an earlier decision from this tab', () => {
    const d1 = receipt({
      decisionId: 'd1',
      requestId: 'r1',
      decision: 'approved',
      versionId: 'v1',
      authorName: 'Maya',
      decidedAt: '2026-12-21T00:01:00.000Z',
    })
    const d2 = receipt({
      decisionId: 'd2',
      requestId: 'r2',
      decision: 'changes_requested',
      versionId: 'v2',
      authorName: 'Sam',
      decidedAt: '2026-12-21T00:02:00.000Z',
    })
    const notice = reconcileDecision({
      previous: session([d1]),
      next: session([d1, d2]),
      ownDecision: null,
      ownIds: new Set(),
      dismissedKey: null,
    })
    expect(notice?.kind).toBe('updated')
    expect(notice?.key).toBe('d2')
    expect(notice?.previous?.authorName).toBe('Maya')
    expect(notice?.current.authorName).toBe('Sam')
  })

  test('suppresses dismissed notice until a newer decision arrives', () => {
    const mine = receipt({
      decisionId: 'd1',
      requestId: 'r1',
      decision: 'approved',
      versionId: 'v1',
      authorName: 'Alex',
      decidedAt: '2026-12-21T00:01:00.000Z',
    })
    const d2 = receipt({
      decisionId: 'd2',
      requestId: 'r2',
      decision: 'changes_requested',
      versionId: 'v1',
      authorName: 'Sam',
      decidedAt: '2026-12-21T00:02:00.000Z',
    })
    const d3 = receipt({
      decisionId: 'd3',
      requestId: 'r3',
      decision: 'approved',
      versionId: 'v2',
      authorName: 'Maya',
      decidedAt: '2026-12-21T00:03:00.000Z',
    })
    const ownRef = decisionRefFromReceipt(mine)
    const ownIds = new Set([ownRef.key, ownRef.requestId!])
    expect(
      reconcileDecision({
        previous: session([mine, d2]),
        next: session([mine, d2]),
        ownDecision: ownRef,
        ownIds,
        dismissedKey: 'd2',
      }),
    ).toBeNull()
    const nextNotice = reconcileDecision({
      previous: session([mine, d2]),
      next: session([mine, d2, d3]),
      ownDecision: ownRef,
      ownIds,
      dismissedKey: 'd2',
    })
    expect(nextNotice?.kind).toBe('superseded')
    expect(nextNotice?.key).toBe('d3')
  })

  test('detects AbortError and handles fallback sessions without decisions array', () => {
    expect(isAbortError(new DOMException('aborted', 'AbortError'))).toBe(true)
    expect(isAbortError(new Error('network'))).toBe(false)

    const fallback = session([])
    delete fallback.decisions
    fallback.status = 'approved'
    fallback.decidedAt = '2026-12-21T00:04:00.000Z'
    fallback.decisionVersionId = 'v2'
    fallback.decisionAuthor = 'Dana'
    fallback.decisionNote = 'Looks good'
    expect(latestDecision(fallback)).toMatchObject({
      status: 'approved',
      versionId: 'v2',
      authorName: 'Dana',
      note: 'Looks good',
    })
  })
})
