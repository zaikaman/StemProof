import { appliedAttempt } from './lookup.ts'
import { assertProfile, resolveProfile, rpcServer, verifiedNetworkHead } from './network.ts'
import type { Attempt, SignedOrder } from './types.ts'

/** Called only for a matching marker. Never reuse an ID if history has
 * disappeared, the scan was interrupted or a second match was observed. */
export async function recoverHash(order: SignedOrder, digest: string, ledger: number): Promise<Attempt | null> {
  try {
    const profile = resolveProfile(order.profile)
    assertProfile(profile, order.purchase)
    if (!Number.isInteger(ledger) || ledger < profile.firstLedger || ledger > 0xffffffff) return null
    const server = rpcServer(profile)
    if (ledger > (await verifiedNetworkHead(server, profile)).sequence) return null
    let cursor = ''
    let match: Attempt | null = null
    const limit = 100
    for (let i = 0; i < 100; ++i) {
      const page = await server._getTransactions(cursor
        ? { pagination: { cursor, limit } }
        : { startLedger: ledger, pagination: { limit } })
      if (page.oldestLedger > ledger || page.latestLedger < ledger || !page.transactions) return null
      for (const row of page.transactions) {
        if (!Number.isInteger(row.ledger) || row.ledger < ledger) return null
        if (row.ledger > ledger) return match
        if (row.status !== 'SUCCESS' || row.feeBump) continue
        let candidate: Attempt
        try {
          // This inspects the payer, all signed arguments and the operation
          // result commitment, including the digest supplied by the marker.
          candidate = appliedAttempt(order, row, digest)
        } catch {
          continue
        }
        if (match) return null
        match = candidate
      }
      if (!page.transactions.length) return match
      if (!page.cursor || page.cursor === cursor) return null
      cursor = page.cursor
    }
  } catch {
    // Keep the order locked on transport errors.
  }
  return null
}
