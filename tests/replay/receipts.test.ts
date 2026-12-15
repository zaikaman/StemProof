import 'fake-indexeddb/auto'
import { beforeAll, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, review, validateOrder } from '@stemproof/generated/stemproof.js'
import { verifyReceipt } from '../../apps/studio/src/receipts/verify'
import { ReceiptClient } from '../../apps/studio/src/receipts/client'
import { db } from '../../apps/studio/src/orders/db'
import { saveOrder } from '../../apps/studio/src/orders/journal'
import { collectOnce } from '../../apps/studio/src/receipts/collect'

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
  expect(verifyReceipt(order, txHash, proof, policy, validators)).toMatchObject({ledger:6249523,txHash})
  expect(() => verifyReceipt(order, txHash, other, policy, validators)).toThrow()
  expect(() => verifyReceipt(order, txHash, proof, policy, new Uint8Array())).toThrow()
  const expired = Buffer.from(JSON.stringify({...JSON.parse(policy.toString()),lastLedger:6249522}))
  expect(() => verifyReceipt(order, txHash, proof, expired, validators)).toThrow()
  order.privateTerms[0].agreement += '!'
  expect(() => verifyReceipt(order, txHash, proof, policy, validators)).toThrow()
})

test('persist collection delay across restart and never promote availability to verified without local checks', async () => {
  const order = orderA()
  const saved = await saveOrder(order, validateOrder(Buffer.from(JSON.stringify(order)), policy))
  const paid = {...saved, status:'paid' as const, txHash}
  await db.orders.put(paid)
  const id:[string,string] = [profile,txHash]
  const now = Date.now()
  const signal = new AbortController().signal
  const base = 'http://localhost:8787'
  const throttled = new ReceiptClient(base, async () => new Response(null, {status:503,headers:{'retry-after':'180'}}))
  await collectOnce(paid, policy, validators, throttled, signal)
  db.close()
  await db.open()
  expect((await db.jobs.get(id))?.nextAt).toBeGreaterThanOrEqual(now + 180000)
  let bundle = other
  let requests = 0
  const collector = new ReceiptClient(base, async input => {
    requests++
    return String(input).endsWith('/bundle') ? new Response(bundle,{headers:{'content-type':'application/json'}})
      : Response.json({state:'available',profile,txHash,ledger:6249523,reason:null,retryAfterSeconds:null})
  })
  await collectOnce(paid, policy, validators, collector, signal)
  expect(requests).toBe(0)
  await db.jobs.update(id, {nextAt:0})
  await collectOnce(paid, policy, validators, collector, signal)
  expect(requests).toBe(2)
  expect(await db.proofs.get(id)).toBeUndefined()
  expect((await db.orders.get(paid.key))?.status).toBe('paid')
  bundle = proof
  await db.jobs.update(id, {nextAt:0})
  await collectOnce(paid, policy, validators, collector, signal, true)
  expect((await db.proofs.get(id))?.bundle.byteLength).toBe(proof.byteLength)
  expect((await db.orders.get(paid.key))?.status).toBe('ready')
  db.close()
})

