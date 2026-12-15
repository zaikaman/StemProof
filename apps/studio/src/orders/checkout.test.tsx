import 'fake-indexeddb/auto'
import policyFile from '../../../../fixtures/trust/policy.json?raw'
import orderFile from '../../../../fixtures/receipts/a/order.json?raw'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { Candidate, Policy } from '@stemproof/stellar'
import { ReceiptClient, ReceiptError } from '../receipts/client'
import { CheckoutReview, OrderDetails, signedOrder, reviewCurrent } from './CheckoutReview'
import { OrderHistory, readRegistration } from './OrderHistory'
import { generate, identify, seal, unseal, transferKey } from '../sealed'
import { rememberTransfer, forgetTransfer } from '../transferMemory'
import { encodeUpdate, readUpdate, progress } from './paymentUpdate'
import { ContributorPayment, PaymentStatus } from './PaymentStatus'
import type { OrderRecord } from './db'

const policy: Policy = JSON.parse(policyFile)
const { purchase, transactionHash } = JSON.parse(orderFile)
const candidate: Candidate = {
  txHash: transactionHash, sequence: '1', minTime: '10', maxTime: '100',
  envelopeXdr: 'private journal only', feeStroops: '1200', availableStroops: '90500000', profile: policy.epoch,
  digest: '00'.repeat(32), fresh: [false, true, false],
}
const order: OrderRecord = {
  key: 'example', digest: candidate.digest, purchase, profile: policy.epoch,
  privateTerms: [0, 1, 2].map(i => ({
    campaignId: 'campaign', recipientId: 'recipient', editor: 'editor', flags: 127,
    useCode: 1, validFrom: '1', validUntil: '200', salt: 'secret', initialRecipe: null,
    agreement: 'Agreement ' + i + ' • 音楽',
  })),
  txHash: transactionHash, candidate, claim: null, status: 'signed_unsent',
  createdAt: 1, updatedAt: 2, checkedAt: null, revision: 1, reason: null,
}
const client = new ReceiptClient('http://localhost:8787')

test('review shows the entire order, separate network costs, and fresh eligibility only', () => {
  const html = renderToStaticMarkup(<OrderDetails order={order} policy={policy} candidate={candidate} />)
  for (const item of order.purchase.items) {
    for (const field of [item.musician, item.source, item.payee, item.acceptBefore,
      policy.signers[item.slot]!.displayLabel, order.privateTerms[item.slot]!.agreement]) {
      expect(html).toContain(field)
    }
  }
  expect(html).toContain('6 XLM')
  expect(html).toContain('0.00012 XLM')
  expect(html).toContain('Spendable balance')
  expect(html).toContain('9.05 XLM')
  expect(html).toContain('6.00012 XLM')
  expect(html).toContain('Testnet')
  expect(html).toContain('Eligible for account creation')
  expect(html).not.toContain('Account created')
  expect(Object.keys(signedOrder(order)).sort()).toEqual(['privateTerms', 'profile', 'purchase'])
})

test('only the reviewed order and policy within the same time window remain actionable', () => {
  const review = {candidate, order, policy, availableStroops: candidate.availableStroops!}
  expect(reviewCurrent(review, structuredClone(order), policy, 99)).toBe(true)
  expect(reviewCurrent(review, order, policy, 100)).toBe(false)
  expect(reviewCurrent(review, order, {...policy, lastLedger: 1}, 99)).toBe(false)
  expect(reviewCurrent(review, {...order, digest: 'changed'}, policy, 99)).toBe(false)
  expect(reviewCurrent(review, {...order, revision: 2}, policy, 99)).toBe(false)
  const changed = structuredClone(order)
  changed.privateTerms[0]!.agreement += '!'
  expect(reviewCurrent(review, changed, policy, 99)).toBe(false)
})

test('status distinguishes unsent, ambiguous and applied states without offering a second payment', () => {
  const html = renderToStaticMarkup(<PaymentStatus order={order} attempts={[]} />)
  expect(html).toContain('Waiting for registration')
  expect(html).toContain('No network fee')
  expect(html).toContain(transactionHash)
  const waiting = renderToStaticMarkup(<CheckoutReview order={order} policy={policy} client={client} />)
  expect(waiting).toContain('Retry registration only')
  expect(waiting).toContain('Recheck payment')
  expect(waiting).not.toMatch(/Approve payment|Resume signed payment|Simulate checkout/)
  const registered = renderToStaticMarkup(<CheckoutReview order={{...order, status:'registered'}} policy={policy} client={client} />)
  expect(registered).toContain('Recheck payment')
  expect(registered).not.toMatch(/Approve payment|Resume signed payment|Simulate checkout/)
  for (const status of ['paid', 'ready', 'pending', 'reconciling', 'awaiting_wallet'] as const) {
    const page = renderToStaticMarkup(<CheckoutReview order={{...order, status}} policy={policy} client={client} />)
    expect(page).not.toMatch(/Approve payment|Resume signed payment|Simulate checkout|Ready offline/)
    expect(page).toContain(transactionHash)
  }
})

test('history imports only explicit files and treats only missing registrations as absent', async () => {
  const html = renderToStaticMarkup(<OrderHistory policy={policy} client={client} onSelect={() => {}} />)
  expect(html).toContain('Import recovery')
  const status = vi.spyOn(client, 'status')
  status.mockRejectedValueOnce(new ReceiptError(404, null)).mockRejectedValueOnce(new ReceiptError(503, 10))
  await expect(readRegistration(client)(policy.epoch, transactionHash)).resolves.toBeNull()
  await expect(readRegistration(client)(policy.epoch, transactionHash)).rejects.toMatchObject({status: 503})
})

test('each encrypted update describes one payout and never upgrades saved evidence to verified', () => {
  for (const [status,state] of Object.entries({
    pending:'submitted',paid:'confirmed',ready:'confirmed',failed:'failed',reconciling:'unresolved',
  })) {
    const row = {...order,status:status as OrderRecord['status']}
    expect(progress(row.status)).toBe(state)
    for (const [index,part] of ['drums','bass','keys'].entries()) {
      const data = encodeUpdate(row,index)
      const item = purchase.items[index]
      expect(readUpdate(data,part)).toMatchObject({part,state,price:item.price,payee:item.payee,
        orderId:purchase.orderId,txHash:transactionHash})
      expect(() => readUpdate(data,'wrong')).toThrow()
      const raw = new TextDecoder().decode(data)
      expect(raw).not.toContain(purchase.items[(index+1)%3].payee)
      expect(raw).not.toContain('Agreement')
      expect(() => readUpdate(new TextEncoder().encode(raw.replace(item.payee,'bad')),part)).toThrow()
    }
  }
  expect(() => encodeUpdate(order,0)).toThrow()
  const verified = encodeUpdate({...order,status:'ready'},1,6249523)
  expect(readUpdate(verified,'bass')).toMatchObject({state:'verified',ledger:6249523})
  expect(readUpdate(new TextEncoder().encode(transactionHash),'bass')).toEqual({txHash:transactionHash})
})

test('only the selected musician can decrypt the payout notice and inspect its limits', async () => {
  const pass = crypto.randomUUID()
  const recipient = await generate(pass)
  const other = await generate(pass)
  const form=new FormData()
  form.set('remembered','yes')
  form.set('pass',pass)
  const account=crypto.randomUUID()
  rememberTransfer(account,recipient.privateKey)
  try {
    await expect(transferKey(form,crypto.randomUUID())).rejects.toThrow()
    expect((await transferKey(form,account)).backup===recipient.privateKey).toBe(true)
  } finally {forgetTransfer()}
  await expect(transferKey(form,account)).rejects.toThrow()
  const data = encodeUpdate({...order,status:'paid'},2)
  const sealed = await seal(data,recipient.publicKey,await identify(recipient.publicKey))
  await expect(unseal(sealed,other.privateKey,pass)).rejects.toThrow()
  const update = readUpdate(await unseal(sealed,recipient.privateKey,pass),'keys')
  const html = renderToStaticMarkup(<ContributorPayment update={update} />)
  for (const field of ['confirmed','2 XLM',purchase.items[2].payee,purchase.orderId,transactionHash,
    'cannot prove payment']) expect(html).toContain(field)
  expect(html).not.toContain(purchase.items[1].payee)
})
