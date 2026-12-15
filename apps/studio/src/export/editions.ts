import { db, type OrderRecord } from '../orders/db'
import type { Prepared } from './prepare'

export type { EditionRecord } from '../orders/db'
export async function saveEdition(order: OrderRecord, prepared: Prepared, current: () => boolean) {
  const { digest, input, decision } = prepared
  const { transactionHash, recipe, masterDigest, signature } = input.manifest.edition
  if (!decision.listening || order.txHash !== transactionHash) throw Error('Edition is not authorized.')
  return db.transaction('rw', db.editions, db.orders, async () => {
    const row = await db.orders.get(order.key)
    if (row?.txHash !== transactionHash || row.digest !== order.digest || !current())
      throw Error('Purchase or arrangement changed.')
    if (!(await db.editions.get(digest))) {
      await db.editions.add({
        key: digest,
        digest,
        orderKey: order.key,
        orderDigest: order.digest,
        transactionHash,
        recipe,
        masterDigest,
        signature,
        createdAt: Date.now(),
      })
      if (!current()) throw Error('Edition cancelled.')
    }
  })
}
export function listEditions(order: OrderRecord) {
  return db.editions.where('orderKey').equals(order.key).reverse().sortBy('createdAt')
}
