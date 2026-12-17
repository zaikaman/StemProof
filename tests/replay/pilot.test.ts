import { expect, test } from 'vitest'
import { checkDeltas, checkPair, requireThirdRejection } from '../live/checks.ts'
import { purchase } from '../../fixtures/receipts/a/order.json'
import capture from '../../fixtures/receipts/a/capture.json'

const negative = {
  ...purchase,
  orderId: '0'.repeat(64),
  items: purchase.items.map(item => item.slot === 2 ? { ...item, price: '1' } : item),
}

test('pilot compares order roles, amounts and fresh key inventory before querying a wallet', () => {
  expect(() => checkPair(negative, purchase, [])).not.toThrow()
  for (const changed of [purchase, { ...negative, orderId: purchase.orderId },
    { ...negative, payer: purchase.items[1]!.payee }, { ...negative, items: negative.items.toReversed() }])
    expect(() => checkPair(changed, purchase, [])).toThrow()
  expect(() => checkPair(negative, purchase, [purchase.items[1]!.musician])).toThrow()
})

test('only the expected minimum-price rejection counts as the negative control', () => {
  requireThirdRejection('HostError: Error(Contract, #8)')
  for (const error of [undefined, 'timeout', 'HostError: Error(Contract, #4)', 'HostError: Error(Contract, #140)'])
    expect(() => requireThirdRejection(error)).toThrow()
})

test('balance checks require all three exact credits and the fee separately on payer', () => {
  const before = ['100000000', null, null, null]
  const after = [String(10000000n - BigInt(capture.fee)), ...purchase.items.map(i=>i.price)]
  checkDeltas(purchase, before, after, capture.fee)
  for (const index of [0, 1, 2, 3]) {
    const changed = [...after]
    changed[index] = String(BigInt(changed[index]!) + 1n)
    expect(() => checkDeltas(purchase, before, changed, capture.fee)).toThrow()
  }
  expect(() => checkDeltas(purchase, before, after, '0')).toThrow()
  expect(() => checkDeltas(purchase, before, after, '1')).toThrow()
  expect(() => checkDeltas(purchase, [...before.slice(0, 3), '0'], after, capture.fee)).toThrow()
})
