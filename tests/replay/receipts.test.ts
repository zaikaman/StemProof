
import { beforeAll, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, review, validateOrder } from '@stemproof/generated/stemproof.js'
import { verifyReceipt } from '../../apps/studio/src/receipts/verify'


const read = (path:string) => readFileSync('fixtures/' + path)
const policy = read('trust/policy.json')
const validators = read('trust/validators.toml')
const profile = JSON.parse(policy.toString()).epoch as string
const txHash = JSON.parse(read('receipts/a/order.json').toString()).transactionHash as string
const proof = read('receipts/a/proof.json')
const other = read('receipts/b/proof.json')
function orderA() {
  const {purchase, privateTerms} = JSON.parse(review(read('masters/a.wav'), undefined, read('briefs/a.json'), policy, validators)).manifest
  return {profile,purchase,privateTerms}
}
beforeAll(() => { initSync({module: readFileSync('generated/stemproof_bg.wasm')}) })

test('authenticate real receipt and reject borrowed proof, changed terms and stale trust', () => {
  const order = orderA()
  expect(verifyReceipt(order, txHash, proof, policy, validators)).toMatchObject({ledger:6297829,txHash})
  expect(() => verifyReceipt(order, txHash, other, policy, validators)).toThrow()
  expect(() => verifyReceipt(order, txHash, proof, policy, new Uint8Array())).toThrow()
  const expired = Buffer.from(JSON.stringify({...JSON.parse(policy.toString()),lastLedger:6297828}))
  expect(() => verifyReceipt(order, txHash, proof, expired, validators)).toThrow()
  order.privateTerms[0].agreement += '!'
  expect(() => verifyReceipt(order, txHash, proof, policy, validators)).toThrow()
})

test('wallet recognition supports an omitted roster without losing settlement checks',()=>{
 const order=orderA()
 const {signers,...deployment}=JSON.parse(policy.toString())
 expect(signers.length).toBeGreaterThan(0)
 const raw=Buffer.from(JSON.stringify(deployment))
 expect(validateOrder(Buffer.from(JSON.stringify(order)),raw)).toBe(validateOrder(Buffer.from(JSON.stringify(order)),policy))
 expect(verifyReceipt(order,txHash,proof,raw,validators).txHash).toBe(txHash)
})
