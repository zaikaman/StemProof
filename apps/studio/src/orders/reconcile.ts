import { lookup, marker, recoverHash } from '@stemproof/stellar'
import { capture } from './capture'
import { db, type OrderRecord } from './db'
import { getAttempts, readOrder, update } from './journal'
import type { Registration } from './submit'

type Outcome = {maxTime:string,outcome:'confirmed'|'failed'|'unknown',resumable:boolean}
type Marker = {state:'unknown'|'conflict'} | {state:'matching',ledger:number} | {state:'absent',closeTime:number}
type StatusLookup = (profile:string,txHash:string) => Promise<Registration|null>

export function decide(attempts:Outcome[],result:Marker) {
  const successes = attempts.filter(a => a.outcome === 'confirmed')
  if (successes.length > 1 || result.state === 'conflict') return 'reconciling'
  if (successes.length === 1) return 'paid'
  if (result.state !== 'absent') return 'reconciling'
  if (!attempts.length) return 'approval'
  // Stellar maxTime is inclusive. Use ledger time from the marker simulation,
  // never the local wall clock, to establish that no attempt can still apply.
  const possible = attempts.filter(a => a.outcome !== 'failed' && BigInt(a.maxTime) >= BigInt(result.closeTime))
  if (!possible.length) return 'failed'
  return possible.length === 1 && possible[0]!.resumable ? 'signed_unsent' : 'reconciling'
}

export async function reconcile(key:string,status:StatusLookup,store=db):Promise<OrderRecord> {
  const row = await store.transaction('rw',store.orders,async () => {
    const current = await readOrder(key,store)
    if (current.status === 'paid' || current.status === 'ready') return current
    return update(store,current,'reconciling',{claim:null,checkedAt:null,reason:null})
  })
  if (row.status !== 'reconciling') return row
  const attempts = await getAttempts(key,store)
  const outcomes:Outcome[] = []
  for (const a of attempts) {
    const actual = await lookup(row,a.txHash,row.digest)
    if (actual) await capture(row,actual,row.digest,store)
    const stage = actual?.stage ?? (a.imported ? null : a.stage)
    outcomes.push({maxTime:a.maxTime,outcome:stage === 'confirmed' || stage === 'failed' ? stage : 'unknown',
      resumable:!a.imported && stage === 'signed_unsent' && a.txHash === row.txHash &&
        a.txHash === row.candidate?.txHash && BigInt(a.maxTime) > BigInt(Math.floor(Date.now()/1000))})
  }

  const result = await marker(row,row.digest)
  const decision = decide(outcomes,result)
  if (result.state === 'matching' && !outcomes.some(o => o.outcome === 'confirmed')) {
    const original = await recoverHash(row,row.digest,result.ledger)
    if (original?.stage === 'confirmed') await capture(row,original,row.digest,store)
  }

  let next:OrderRecord['status'] = decision
  let reason = result.state === 'conflict' ? 'Order digest conflict' : 'Settlement unresolved'
  if (decision === 'signed_unsent' && row.txHash) {
    // The first PUT might have committed without a reply. Only a deliberate
    // resume may retry registration; reconciliation never broadcasts.
    try {
      const job = await status(row.profile,row.txHash)
      if (job && (job.txHash !== row.txHash || job.profile !== row.profile || job.state !== 'pending_rpc')) {
        next = 'reconciling'
        reason = 'Check existing registration'
      } else if (job) next = 'registered'
    } catch {
      reason = 'Registration unavailable. Payment unsent.'
    }
  }

  return store.transaction('rw',store.orders,store.attempts,async () => {
    const current = await readOrder(key,store)
    // A capture, recovery import or another tab may have superseded this check.
    if (current.revision !== row.revision || current.status !== 'reconciling') return current
    if (next === 'paid') throw Error('Missing durable capture')
    if (next === 'registered' && row.txHash)
      await store.attempts.update([row.profile,row.txHash],{registeredAt:Date.now(),updatedAt:Date.now()})
    return update(store,current,next,{checkedAt:Date.now(),
      reason:next === 'reconciling' ? reason : next === 'signed_unsent' ? 'Registration required' : null})
  })
}
