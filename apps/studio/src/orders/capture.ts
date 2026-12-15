import { validateApplied, type Attempt, type SignedOrder } from '@stemproof/stellar'
import { db, orderKey } from './db'
import { recordApplied } from './journal'

/** Persist before any archive or collector requests. A failed write leaves
 * the existing send record in place for reconciliation after restart. */
export async function capture(order: SignedOrder, attempt: Attempt, digest: string, store = db) {
  validateApplied(order, attempt, digest)
  await recordApplied(orderKey(order), attempt, store)
}
