import { expect, test } from 'vitest'
import { payouts, payoutCsv } from './payouts'
test('payouts group by UTC month and recording without losing stroops', () => {
  const a = {
    createdAt: '2026-11-30T23:59:59Z',
    stemTitle: '=1+"a"\ntrack',
    ledger: 1,
    orderId: 'o',
    txHash: 't',
    stemId: 'a',
    buyerWallet: 'buyer',
    priceStroops: '9007199254740993',
  }
  const rows = [a, { ...a, stemId: 'b' }, { ...a, createdAt: '2026-12-01T00:00:00Z', priceStroops: '2', txHash: 'u' }]
  const summary = payouts(rows, '', '', '2026-11-30')
  expect(summary.transactions).toBe(1)
  expect(summary.total).toBe(18014398509481986n)
  expect(summary.trend).toHaveLength(2)
  expect(payouts(rows, 'a', '2026-12-01', '').total).toBe(2n)
  expect(payoutCsv(rows)).toContain('"\'=1+""a""\ntrack"')
})
