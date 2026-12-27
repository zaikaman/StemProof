import { db } from '../orders/db'
import { encodeX402PaymentProof, type AgentFetch, type X402PaymentProof } from './agentClient'

export type PendingPayment = {
  smartAccount: string
  wallet: string
  orderId: string
  body: string
  proof: X402PaymentProof
}

export async function assertDelegateActive(smartAccount: string, key: string) {
  const account = await db.smartAccounts.get(smartAccount)
  const delegate = account?.delegates.find(d => d.delegatePubkey === key)
  if (delegate && (!delegate.active || delegate.revokedAt))
    throw Error('Delegate is paused or revoked. Check Campaigns before purchasing.')
  const pending = await db.pendingPayments.get(smartAccount)
  if (pending) throw Error('Recover the previous payment in Library before purchasing. ' + pending.proof.txHash)
}

export function reservePayment(payment: PendingPayment, key: string) {
  return db.transaction('rw', db.pendingPayments, db.smartAccounts, async () => {
    await assertDelegateActive(payment.smartAccount, key)
    await db.pendingPayments.add(payment)
  })
}

export function finishPayment(account: string, hash: string) {
  return db.pendingPayments.where('smartAccount').equals(account)
    .filter(p => p.proof.txHash === hash).delete()
}

// Retry only the original proof. Never call a wallet, regenerate an order or submit a transaction.
export async function recoverPayments(wallet: string, fetcher: AgentFetch, signal: AbortSignal) {
  const pending = await db.pendingPayments.where('wallet').equals(wallet).toArray()
  const unresolved: string[] = []
  for (const p of pending) {
    signal.throwIfAborted()
    try {
      const result = await fetcher('/api/v4/agent-pay/procure', {
        method: 'POST', body: p.body, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: { 'Content-Type': 'application/json', 'X-Payment-Proof': encodeX402PaymentProof(p.proof) },
      })
      const data = await result.json()
      if (data.txHash === p.proof.txHash && (
        (result.status === 200 && data.state === 'approved') ||
        (result.status === 202 && data.state === 'verifying') ||
        (result.status === 422 && data.state === 'quarantined')
      )) {
        await finishPayment(p.smartAccount, p.proof.txHash)
        continue
      }
    } catch {
      signal.throwIfAborted()
    }
    unresolved.push(p.proof.txHash)
  }
  if (unresolved.length)
    throw Error('Receipt pending for ' + unresolved.join(', ') + '. Refresh Library to recheck. Do not pay again.')
}
