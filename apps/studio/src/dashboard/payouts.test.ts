import { expect, test } from 'vitest'
import { TESTNET_USDC } from '@stemproof/stellar'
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

test('payout totals, transactions and trend use exact UTC filters and period keys', () => {
  const a = {
    createdAt: '2026-11-30T23:59:59Z',
    stemTitle: 'Track A',
    ledger: 1,
    orderId: 'order-a',
    txHash: 'tx-same',
    stemId: 'a',
    buyerWallet: 'buyer',
    priceStroops: '9007199254740993',
  }
  const rows = [
    { ...a, createdAt: '2026-12-01T00:00:00Z', stemId: 'b', stemTitle: 'Track B', txHash: 'tx-b', priceStroops: '2' },
    a,
    { ...a, createdAt: '2026-11-01T00:00:00Z', txHash: 'tx-same', priceStroops: '5' },
  ]

  const all = payouts(rows, '', '', '')
  expect(all.sales).toHaveLength(3)
  expect(all.total).toBe(9007199254741000n)
  expect(all.transactions).toBe(2)
  expect(all.trend.map(([key, value]) => [key, value.month, value.name, value.amount, value.count])).toEqual([
    ['2026-11/XLM/a', '2026-11', 'Track A', 9007199254740998n, 2],
    ['2026-12/XLM/b', '2026-12', 'Track B', 2n, 1],
  ])

  expect(payouts(rows, 'a', '', '').sales).toHaveLength(2)
  expect(payouts(rows, 'b', '', '').total).toBe(2n)
  expect(payouts(rows, '', '2026-12-01', '').sales).toHaveLength(1)
  expect(payouts(rows, '', '2026-11-30', '2026-11-30').sales).toHaveLength(1)
  expect(payouts(rows, '', '', '2026-11-30').sales).toHaveLength(2)
  expect(payouts(rows, 'a', '2026-11-01', '2026-11-01').total).toBe(5n)
  expect(payouts(rows, 'a', '', '2026-11-01').sales).toHaveLength(1)
})

test('payout CSV writes the exact header, network and row order', () => {
  const row = {
    createdAt: '2026-11-30T23:59:59Z',
    stemTitle: '=SUM(A1)',
    ledger: 7,
    orderId: 'order-1',
    txHash: 'tx-1',
    stemId: 'stem-1',
    buyerWallet: 'buyer',
    priceStroops: '10',
  }
  expect(payoutCsv([row])).toBe(
    '"Recording","Recording ID","Recorded UTC","Ledger","Transaction","Order","Network","Asset","Smallest units","Treasury routing ID"\r\n' +
      '"\'=SUM(A1)","stem-1","2026-11-30T23:59:59.000Z","7","tx-1","order-1","Stellar Testnet","XLM","10",""',
  )
  const cell = (title: string) => payoutCsv([{ ...row, stemTitle: title, ledger: 1 }]).split('\r\n')[1]!.split(',')[0]!
  expect(cell('\tTab')).toBe('"\'\tTab"')
  expect(cell('\rCr')).toBe('"\'\rCr"')
  expect(cell('\nLf')).toBe('"\'\nLf"')
  expect(cell('+Plus')).toBe('"\'+Plus"')
  expect(cell('-Minus')).toBe('"\'-Minus"')
  expect(cell('@At')).toBe('"\'@At"')
  expect(cell('  =Indent')).toBe('"\'  =Indent"')
  expect(cell('safe')).toBe('"safe"')
  expect(cell('a"b')).toBe('"a""b"')
})

test('payout CSV labels and filters XLM and USDC rows independently', () => {
  const base = {
    createdAt: '2026-12-01T00:00:00Z',
    stemTitle: 'Track',
    ledger: 9,
    orderId: 'order-1',
    txHash: 'tx-1',
    stemId: 'stem-1',
    buyerWallet: 'buyer',
    priceStroops: '10',
  }
  const rows = [base, { ...base, stemId: 'stem-2', orderId: 'order-2', asset: TESTNET_USDC.contractId }]
  const all = payoutCsv(rows).split('\r\n')
  expect(all).toHaveLength(3)
  expect(all[1]).toContain('"stem-1"')
  expect(all[1]).toContain('"XLM"')
  expect(all[2]).toContain('"stem-2"')
  expect(all[2]).toContain('"USDC"')

  const xlmOnly = payoutCsv(rows, 'XLM').split('\r\n')
  expect(xlmOnly).toHaveLength(2)
  expect(xlmOnly[1]).toContain('"stem-1"')
  expect(xlmOnly[1]).toContain('"XLM"')

  const usdcOnly = payoutCsv(rows, 'USDC').split('\r\n')
  expect(usdcOnly).toHaveLength(2)
  expect(usdcOnly[1]).toContain('"stem-2"')
  expect(usdcOnly[1]).toContain('"USDC"')
})
