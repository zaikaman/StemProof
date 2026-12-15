import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { appliedAttempt, paymentSummary, type SignedOrder } from '@stemproof/stellar'
import { purchase } from '../../../../fixtures/receipts/b/order.json'
import saved from '../../../../fixtures/receipts/b/capture.json'
import { StudioDB } from './db'
import { getAttempts, readOrder, saveOrder } from './journal'
import { capture } from './capture'

const order: SignedOrder = { profile: 'testnet-p30-20261215', purchase, privateTerms: [] }
const digest = '3e5862a3ce556b000b9ccdac7eef1d49af52ed9629eaf56e15934af5b7a74034'

test('preserve historical paid B after restart, no new recipients, no premature offline readiness', async () => {
  const db = new StudioDB(crypto.randomUUID())
  try {
    const { key } = await saveOrder(order, digest, db)
    const attempt = appliedAttempt(order, {
      ...saved, status: 'SUCCESS' as never, txHash: saved.hash, feeBump: false, createdAt: 1797272000, applicationOrder: 1,
    }, digest)
    await expect(capture(order, { ...attempt, feeStroops: '0' }, digest, db)).rejects.toThrow()
    expect(await getAttempts(key, db)).toHaveLength(0)
    await capture(order, attempt, digest, db)
    db.close()
    await db.open()
    expect(await readOrder(key, db)).toMatchObject({ status: 'paid', txHash: saved.hash })
    const history = await getAttempts(key, db)
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject(attempt)
    expect(paymentSummary(order, history[0]!, digest)).toEqual({
      feeStroops: saved.fee,
      transfers: purchase.items.map(({ slot, payee, price }) => ({ slot, payee, price, created: false })),
    })
  } finally {
    await db.delete()
  }
})
