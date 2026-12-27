import { reviewConfidential } from '../../packages/privateReview.ts'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { confidentialGrant, confidentialOpening, initSync } from '@stemproof/generated/stemproof.js'
initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
it('opens only the matching scoped transfer and rejects altered evidence', () => {
  const data = readFileSync('fixtures/confidential/checkout.conf')
  const key = readFileSync('fixtures/confidential/rehearsal.spview')
  const check = (k?: Uint8Array) => JSON.parse(reviewConfidential(data, k))
  expect(check()).toMatchObject({ status: 'unknown', reason: 'VIEW_KEY_MISSING', amount: null })
  expect(check(key)).toMatchObject({
    status: 'pass',
    reason: 'CONFIDENTIAL_MATCH',
    amount: key.readBigUInt64BE(36).toString(),
  })
  const wrong = Buffer.from(key)
  wrong[75] = wrong[75]! ^ 1
  expect(check(wrong)).toMatchObject({ status: 'fail', reason: 'CONFIDENTIAL_MISMATCH', amount: null })
  data[250] = data[250]! ^ 1
  expect(check(key).status).toBe('fail')
})

it('labels the authenticated deployment and prevents a proof downgrade', () => {
  const data = readFileSync('fixtures/confidential/zk-studio.conf')
  const opening = readFileSync('fixtures/confidential/zk-studio.spview')
  const end = 20 + data.readUInt32BE(8)
  const order = data.subarray(20, end)
  const transfer = data.subarray(end, end + data.readUInt32BE(12))
  expect(confidentialOpening(transfer, opening)).toBe(70_000_000n)
  expect(confidentialOpening(transfer, readFileSync('fixtures/confidential/studio.spview'))).toBeUndefined()
  const digest = confidentialGrant(order, true)
  expect(digest).toHaveLength(32)
  expect(confidentialGrant(order, false)).toEqual(digest)
  const changed = JSON.parse(order.toString())
  changed.items[0].price = '1'
  expect(() => confidentialGrant(Buffer.from(JSON.stringify(changed)), false)).toThrow()
  expect(JSON.parse(reviewConfidential(data, opening))).toMatchObject({
    status: 'pass',
    proofSystem: 'UltraHonk-ZK',
    ledger: 6456332,
    amount: '70000000',
  })
  expect(JSON.parse(reviewConfidential(data))).toMatchObject({
    status: 'unknown',
    proofSystem: 'UltraHonk-ZK',
    amount: null,
  })
  expect(
    JSON.parse(reviewConfidential(data, readFileSync('fixtures/confidential/studio.spview'))),
  ).toMatchObject({ status: 'fail', amount: null })
})
