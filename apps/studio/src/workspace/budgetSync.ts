import { liveQuery } from 'dexie'
import { ARRANGEMENT_V4_SA as profile } from '../../../../packages/stellar/src/deployment'
import { readOnChainBudget, readOnChainDelegate, type SmartAccountRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { db } from '../orders/db'

export function walletAccounts(wallet: string) {
  return db.smartAccounts.where('networkId').equals(profile.networkId)
    .filter(a => !a.ownerWallet || a.ownerWallet === wallet).toArray()
}

export function available(cap: string, spent: string) {
  const left = BigInt(cap) - BigInt(spent)
  return left > 0n ? left : 0n
}

// Merge into the current row after RPC completes. A concurrent delegate edit
// or a newer ledger observation must not be overwritten by an older poll.
export async function syncBudget(account: SmartAccountRecord) {
  const [budget, delegates] = await Promise.all([
    readOnChainBudget(account.contractId, account.asset, profile),
    Promise.all(account.delegates.filter(d => d.active && !d.revokedAt).map(async d => ({
      key: d.delegatePubkey,
      value: await readOnChainDelegate(account.contractId, d.delegatePubkey, profile).catch(() => null),
    }))),
  ])
  if (!budget) throw Error('Campaign budget unavailable')
  await db.transaction('rw', db.smartAccounts, db.agentSessions, async () => {
    const current = await db.smartAccounts.get(account.contractId)
    if (!current || current.asset !== account.asset || budget.spent < BigInt(current.spent)) return
    const spent = String(budget.spent)
    const budgetCap = String(budget.cap)
    const accountLeft = available(budgetCap, spent)
    const next = current.delegates.map(d => {
      const live = delegates.find(row => row.key === d.delegatePubkey)?.value
      if (!live || !d.active || live.spent < BigInt(d.spent)) return d
      return { ...d, spent: String(live.spent), budgetCap: String(live.cap), maxPerOrder: String(live.maxPerOrder) }
    })
    const updates = { spent, budgetCap, maxPerOrder: String(budget.maxPerOrder), delegates: next }
    if (spent !== current.spent || budgetCap !== current.budgetCap || updates.maxPerOrder !== current.maxPerOrder ||
        JSON.stringify(next) !== JSON.stringify(current.delegates) || !current.budgetCheckedAt ||
        Date.now() - current.budgetCheckedAt > 60000) {
      await db.smartAccounts.update(current.contractId, { ...updates, budgetCheckedAt: Date.now() })
    }
    const sessions = await db.agentSessions.where('smartAccount').equals(current.contractId).toArray()
    for (const session of sessions) {
      const d = next.find(row => row.delegatePubkey === session.delegatePubkey)
      if (!d) continue
      const left = available(d.budgetCap, d.spent)
      const remaining = String(left < accountLeft ? left : accountLeft)
      if (remaining !== session.remainingCap && (BigInt(remaining) < BigInt(session.remainingCap) ||
          delegates.some(row => row.key === d.delegatePubkey && row.value))) {
        await db.agentSessions.update(session.sessionId, { remainingCap: remaining })
      }
    }
  })
}

export function watchBudgets(wallet: string, changed: (accounts: SmartAccountRecord[]) => void) {
  let accounts: SmartAccountRecord[] = []
  let stopped = false
  let running = false
  let repeat = false
  async function refresh() {
    if (stopped || !navigator.onLine || document.hidden) return
    if (running) { repeat = true; return }
    running = true
    do {
      repeat = false
      // A failed RPC leaves the last confirmed counters intact.
      await Promise.allSettled(accounts.map(syncBudget))
    } while (repeat && !stopped)
    running = false
  }
  const sub = liveQuery(() => walletAccounts(wallet)).subscribe({
    next(rows) {
      const added = rows.some(row => !accounts.some(a => a.contractId === row.contractId && a.delegates.length === row.delegates.length))
      accounts = rows
      changed(rows)
      if (added) void refresh()
    },
    error() { /* Offline storage unavailable. Keep wallet balance polling independent. */ },
  })
  const events = ['focus', 'online', 'stemproof-budget-changed']
  for (const event of events) window.addEventListener(event, refresh)
  document.addEventListener('visibilitychange', refresh)
  const timer = window.setInterval(refresh, 30000)
  return () => {
    stopped = true
    sub.unsubscribe()
    window.clearInterval(timer)
    for (const event of events) window.removeEventListener(event, refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}
