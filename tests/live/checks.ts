import assert from 'node:assert/strict'
import type { Purchase } from '../../packages/stellar/src/types.ts'

// Inputs have already passed Rust signature and policy validation.
export function checkPair(negative: Purchase, purchase: Purchase, historicalKeys: string[]) {
  assert.notEqual(negative.orderId, purchase.orderId)
  assert.equal(negative.payer, purchase.payer)
  assert.equal(negative.items.length, 3)
  assert.equal(purchase.items.length, 3)
  purchase.items.forEach((item, slot) => {
    const invalid = negative.items[slot]!
    assert.equal(item.slot, slot)
    assert.equal(invalid.slot, slot)
    assert.equal(item.price, '20000000')
    assert.equal(invalid.price, slot === 2 ? '1' : item.price)
    assert(!historicalKeys.includes(item.musician))
    for (const key of ['musician', 'payee', 'source'] as const) assert.equal(item[key], invalid[key])
  })
}

export function requireThirdRejection(error: unknown) {
  // Protocol 30 native SAC under-minimum rejection recorded in T046.
  assert(typeof error === 'string' && /^HostError:\s*Error\(Contract,\s*#14\)/.test(error.trim()))
}

type Balances = (string | null)[]
export function checkDeltas(order: Purchase, before: Balances, after: Balances, fee: string) {
  assert.equal(before.length, 4)
  assert.equal(after.length, 4)
  assert.equal(before[3], null)
  assert(before[0] && after[0] && BigInt(fee) > 0n)
  let debit = BigInt(fee)
  for (const { slot, price } of order.items) {
    const current = after[slot + 1]
    assert(current)
    assert.equal(BigInt(current) - BigInt(before[slot + 1] ?? '0'), BigInt(price))
    debit += BigInt(price)
  }
  assert.equal(BigInt(before[0]) - BigInt(after[0]), debit)
}
