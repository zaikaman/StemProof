// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { Listing } from '../catalog/arrangement'
import { clearManualReview, loadManualReview, reviewRecordings, saveManualReview, type ManualReviewHandoff } from './manualReview'

it('keeps a multi-recording escalation bound to one request and its complete signed catalog selection', () => {
  const catalog: Listing[] = JSON.parse(readFileSync('fixtures/arrangement-catalog-v4.json', 'utf8'))
  const rows = catalog.filter(r => r.grant.asset === r.grant.nativeSac).slice(0, 2)
    .map(row => ({ ...row, id: crypto.randomUUID() }))
  expect(rows).toHaveLength(2)
  const request: ManualReviewHandoff = {
    procurementId: crypto.randomUUID(), reason: 'over_per_order_cap', message: 'Over limit',
    asset: rows[0]!.grant.asset, assetSymbol: 'XLM', savedAt: new Date().toISOString(),
    items: rows.map(({ grant }) => ({ source: grant.source, payee: grant.payee, price: grant.minPrice })),
  }
  try {
    saveManualReview(request)
    expect(loadManualReview()).toBeNull()
    expect(loadManualReview(crypto.randomUUID())).toBeNull()
    const saved = loadManualReview(request.procurementId)!
    expect(reviewRecordings(saved, rows.toReversed())).toEqual(rows)
    expect(reviewRecordings(saved, rows.slice(0, 1))).toEqual([])
    expect(reviewRecordings(saved, [...rows, rows[0]!])).toEqual([])
    expect(reviewRecordings(saved, [{ ...rows[0]!, active: false }, rows[1]!])).toEqual([])
    expect(reviewRecordings(saved, rows.map(row => ({ ...row, grant: { ...row.grant, minPrice: '0' } })))).toEqual([])
  } finally {
    clearManualReview()
  }
})
