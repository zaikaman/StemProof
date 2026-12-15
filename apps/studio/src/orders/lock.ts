import type { Candidate } from '@stemproof/stellar'
import { db, type OrderRecord } from './db'
import { readOrder, update } from './journal'

export function checkBounds(order:OrderRecord, candidate:Candidate) {
  const now = BigInt(Math.floor(Date.now()/1000))
  const until = BigInt(candidate.maxTime)
  if (candidate.profile !== order.profile || candidate.digest !== order.digest ||
      BigInt(candidate.minTime) > now || now >= until || until-now > 900n ||
      order.purchase.items.some(item => BigInt(item.acceptBefore) <= until))
    throw Error('Review expired or order changed')
}

export function owned(order:OrderRecord,token:string) {
  const candidate = order.candidate
  if (!candidate || order.claim !== token || !token) throw Error('Approval superseded')
  checkBounds(order,candidate)
  return candidate
}

export async function claim(key:string,candidate:Candidate,store=db) {
  return store.transaction('rw',store.orders,store.attempts,async () => {
    const row = await readOrder(key,store)
    if (row.status !== 'approval' || row.claim) throw Error('Order already in progress')
    checkBounds(row,candidate)
    if (await store.attempts.get([row.profile,candidate.txHash])) throw Error('Hash already signed')
    const token = crypto.randomUUID()
    await update(store,row,'awaiting_wallet',{candidate,claim:token,reason:null,checkedAt:null})
    return token
  })
}

// Only a new user action after reconciliation may reclaim a signed attempt.
export async function resume(key:string,store=db):Promise<string> {
  return store.transaction('rw',store.orders,store.attempts,async () => {
    const row = await readOrder(key,store)
    if (!row.checkedAt || Date.now()-row.checkedAt > 60_000 || row.claim || !row.candidate ||
        !row.txHash || row.txHash !== row.candidate.txHash ||
        (row.status !== 'registered' && row.status !== 'signed_unsent')) throw Error('Reconcile before resuming')
    const attempt = await store.attempts.get([row.profile,row.txHash])
    if (!attempt || attempt.imported || attempt.stage !== 'signed_unsent') throw Error('Cannot resume')
    checkBounds(row,row.candidate)
    const token = crypto.randomUUID()
    await update(store,row,row.status,{claim:token,checkedAt:null})
    return token
  })
}

export async function cancel(key:string,store=db,token?:string):Promise<void> {
  await store.transaction('rw',store.orders,async () => {
    const row = await readOrder(key,store)
    if (!row.claim || (token && row.claim !== token)) return
    const target = row.status === 'awaiting_wallet' ? 'approval' : 'reconciling'
    await update(store,row,target,{claim:null,checkedAt:null,reason:'Approval cancelled'})
  })
}
