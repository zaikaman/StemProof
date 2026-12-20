import { expect, test } from 'vitest'
import type { Receipt } from '@stemproof/ui'
import { latestDecision } from './latestDecision'

function review(id: string, decidedAt: string, versionId: string) {
  const event = {
    reviewId: id, versionId, decision: 'approved' as const,
    editionDigest: versionId === id ? 'edition' : null,
    orderDigest: versionId === id ? 'order' : null,
  }
  const receipt = { event, decidedAt } as Receipt
  return {
    id, decidedAt, editionDigest: 'edition', txHash: 'tx', deliveryVersionId: id,
    decisionVersionId: versionId, status: event.decision,
    decisions: [{ receipt, decidedAt, versionId, status: event.decision, authorName: '', note: '', previewHash: null }],
  }
}

const a = review('A', '2026-01-01T00:00:00Z', 'A')
const b = review('B', '2026-01-02T00:00:00Z', 'alternative')
const summary = (reviews: Parameters<typeof latestDecision>[0]) => latestDecision(reviews, 'edition', 'tx', 'order')

test('a newer approval on another link can concern a different preview', () => {
  for (const rows of [[a, b], [b, a]]) {
    expect(summary(rows)).toContain('different preview')
    expect(summary(rows)).toContain(b.decidedAt)
    expect(summary(rows)).not.toContain(a.decidedAt)
  }
})

test('other purchases and editions do not supersede the delivery decision', () => {
  expect(summary([a, { ...b, txHash: 'other' }, { ...b, editionDigest: 'other' }])).toContain('Approved on ' + a.decidedAt)
})

test('missing evidence and ambiguous chronology never restore an older approval', () => {
  expect(summary([a, { ...b, decisions: [] }])).toBe('Unknown')
  expect(summary([a, { ...b, decidedAt: a.decidedAt }])).toBe('Unknown')
  expect(summary([a, { ...b, decidedAt: null }])).toBe('Unknown')
})
