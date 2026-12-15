import { strictJson } from '@stemproof/generated/stemproof.js'
import { db, type OrderRecord } from '../orders/db'
import { markReady } from '../orders/journal'
import { ReceiptClient, ReceiptError } from './client'
import { verifyReceipt } from './verify'

export const stalledAfter = 15 * 60 * 1000
const polling = new Set<string>()

// Only poll confirmed orders. Manual recollection can register the same
// public reference again, but has no access to a wallet or send operation.
export async function collectOnce(
  order: OrderRecord, policy: Uint8Array, validators: Uint8Array,
  client: ReceiptClient, signal: AbortSignal, manual = false,
) {
  const {profile, txHash, key} = order
  if (!txHash || order.status !== 'paid' || polling.has(key)) return
  polling.add(key)
  try {
    const id: [string,string] = [profile,txHash]
    const old = await db.jobs.get(id)
    if (old && (old.nextAt > Date.now() || (!manual && ['blocked','invalid'].includes(old.state)))) return
    const job = old ?? {profile,txHash,startedAt: order.updatedAt, state:'pending_rpc',nextAt:0}
    if (!old) await db.jobs.put(job)
    let delay = 10
    try {
      const status = manual ? await client.register(profile,txHash,signal) : await client.status(profile,txHash,signal)
      delay = Math.max(5,status.retryAfterSeconds ?? 10)
      job.state = status.state
      if (status.state === 'available') {
        const bundle = await client.bundle(profile,txHash,signal)
        signal.throwIfAborted()
        try {
          verifyReceipt(order,txHash,bundle,policy,validators,status.ledger)
        } catch {
          await db.jobs.put({...job,state:'invalid',nextAt:Date.now()})
          return
        }
        await markReady(key,txHash,bundle)
        await db.jobs.delete(id)
        return
      }
      if (status.state === 'blocked') delay = status.retryAfterSeconds ?? 0
    } catch (error) {
      signal.throwIfAborted()
      const missing = error instanceof ReceiptError && error.status === 404
      job.state = missing ? 'blocked' : 'unavailable'
      delay = (error instanceof ReceiptError && error.retryAfterSeconds) || (missing ? 0 : 30)
    }
    await db.jobs.put({...job,nextAt:Date.now() + delay * 1000})
  } finally {
    polling.delete(key)
  }
}

// A page restart retains both the original clock and the collector's delay.
// Polling the local index discovers newly confirmed orders without resending.
export async function resumeCollection(
  policy: Uint8Array, validators: Uint8Array, client: ReceiptClient, signal: AbortSignal,
) {
  const {epoch} = JSON.parse(strictJson(policy))
  try {
    while (!signal.aborted) {
      const paid = await db.orders.where('status').equals('paid').toArray()
      for (const order of paid) {
        if (signal.aborted) return
        if (order.profile === epoch) await collectOnce(order, policy, validators, client, signal)
      }
      if (signal.aborted) return
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(done, 5000)
        signal.addEventListener('abort', done, {once:true})
      })
    }
  } catch (error) {
    if (!signal.aborted) throw error
  }
}
