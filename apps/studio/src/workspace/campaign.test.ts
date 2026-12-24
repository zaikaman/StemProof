import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { groupCampaigns, delivery, payments } from './campaign'
import type { Saved } from '../catalog/arrangement'
import type { Brief } from '../catalog/brief'

const fixture = (file: string) => JSON.parse(readFileSync('fixtures/receipts/arrangement/' + file + '.json', 'utf8'))
const brief: Brief = fixture('brief')
const order = fixture('manifest')
const purchase = {
  brief,
  account: order.purchase.payer,
  txHash: order.edition.transactionHash,
  state: 'settled',
  order,
} as Saved
const now = Number(brief.useAt)
const { from, until } = delivery(purchase, brief, [], now)

test('identical labels never merge other campaigns or recipients', () => {
  const orders = [
    purchase,
    { ...purchase, brief: { ...brief, campaignId: 'c'.repeat(64) } },
    { ...purchase, brief: { ...brief, recipientId: 'd'.repeat(64) } },
  ]
  expect(groupCampaigns([], [], orders)).toHaveLength(3)
})
test('typing client and campaign without a brief or checkout never creates a campaign', () => {
  const unbriefedDraft = {
    id: 'draft-1',
    name: 'Untitled mix',
    licensing: {
      client: 'Acme',
      campaign: 'Draft Launch',
      ids: { campaignId: 'e'.repeat(64), recipientId: 'f'.repeat(64) },
    },
  }
  expect(groupCampaigns([], [unbriefedDraft as never], [])).toHaveLength(0)

  const linkedOrder = { ...purchase, brief: { ...brief, campaignId: 'e'.repeat(64), recipientId: 'f'.repeat(64) } }
  const grouped = groupCampaigns([], [unbriefedDraft as never], [linkedOrder])
  expect(grouped).toHaveLength(1)
  expect(grouped[0]!.mixes).toHaveLength(1)
})

test('only settled external payments count, in integer stroops by wallet', () => {
  const result = payments([purchase, { ...purchase, state: 'failed' }, { ...purchase, state: 'pending' }])
  expect(result.spent).toBe(80000000n)
  expect(result.payees.size).toBe(3)
  expect([...result.payees.values()].sort()).toEqual([20000000n, 20000000n, 40000000n])
})
test('settlement alone never authorizes a delivery', () => {
  expect(delivery(purchase, brief, [], now).status).toBe('Needs evidence')
  for (const now of [from - 1, until]) expect(delivery(purchase, brief, [], now).status).toBe('Blocked')
  expect(delivery(purchase, { ...brief, useAt: String(until) }, [], now).status).toBe('Blocked')
  expect(delivery(purchase, { ...brief, recipientId: 'c'.repeat(64) }, [], now).status).toBe('Blocked')
})
