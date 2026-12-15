import type { Attempt, SignedOrder } from '@stemproof/stellar'
import { db, orderKey, type OrderRecord, type StoredAttempt, type StudioDB } from './db'
import { transition, type Status } from './state'

export async function readOrder(key:string, store=db): Promise<OrderRecord> {
  const row = await store.orders.get(key)
  if (!row) throw Error('Unknown order')
  return row
}

// Called inside the same write transaction as the corresponding attempt update.
export async function update(store:StudioDB, row:OrderRecord, status:Status, fields:Partial<Pick<OrderRecord,
  'candidate'|'claim'|'reason'|'txHash'|'checkedAt'>> = {}): Promise<OrderRecord> {
  const next = {...row,...fields,status:transition(row.status,status),updatedAt:Date.now(),revision:row.revision+1}
  await store.orders.put(next)
  return next
}

export async function saveOrder(order:SignedOrder,digest:string,store=db):Promise<OrderRecord> {
  const key = orderKey(order)
  return store.transaction('rw',store.orders,async () => {
    const old = await store.orders.get(key)
    if (old) {
      if (old.digest !== digest) throw Error('Order digest conflict')
      return old
    }
    const now = Date.now()
    const row:OrderRecord = {key,profile:order.profile,purchase:order.purchase,privateTerms:order.privateTerms,
      digest,status:'approval',createdAt:now,updatedAt:now,checkedAt:null,txHash:null,candidate:null,
      claim:null,revision:0,reason:null}
    await store.orders.add(row)
    return row
  })
}

export function getAttempts(key:string,store=db):Promise<StoredAttempt[]> {
  return store.attempts.where('key').equals(key).sortBy('createdAt')
}

export function toAttempt(a:Attempt):Attempt {
  const {txHash,sequence,minTime,maxTime,stage,envelopeXdr,ledger,resultXdr,resultMetaXdr,feeStroops} = a
  return {txHash,sequence,minTime,maxTime,stage,envelopeXdr,ledger,resultXdr,resultMetaXdr,feeStroops}
}

export async function append(store:StudioDB,order:OrderRecord,attempt:Attempt,imported:boolean) {
  const last = await store.attempts.where('[key+createdAt]').between(
    [order.key,0],[order.key,Number.MAX_SAFE_INTEGER]).last()
  const now = Math.max(Date.now(),(last?.createdAt ?? 0)+1)
  await store.attempts.add({...toAttempt(attempt),key:order.key,profile:order.profile,digest:order.digest,
    createdAt:now,updatedAt:now,imported,registeredAt:null,sendStartedAt:null})
}

// Caller validates the complete recovery snapshot before crossing this boundary.
// Add-only semantics keep imported claims separate from local send authority.
export async function mergeAttempts(order:SignedOrder,digest:string,attempts:Attempt[],store=db):Promise<void> {
  if (!attempts.length) throw Error('Missing signed attempts')
  await store.transaction('rw',store.orders,store.attempts,async () => {
    const row = await saveOrder(order,digest,store)
    let added = false
    for (const attempt of attempts) {
      const previous = await store.attempts.get([row.profile,attempt.txHash])
      if (previous) {
        if (previous.key !== row.key || JSON.stringify(toAttempt(previous)) !== JSON.stringify(toAttempt(attempt)))
          throw Error('Conflicting journal entry')
      } else {
        await append(store,row,attempt,true)
        added = true
      }
    }
    if (added && row.status !== 'paid' && row.status !== 'ready')
      await update(store,row,'reconciling',{claim:null,checkedAt:null,
        txHash:row.txHash ?? attempts.at(-1)!.txHash,reason:'Imported history requires reconciliation'})
  })
}

// Only the RPC capture path may record an applied result. A failed result still
// requires exclusion of other attempts and a marker lookup before another try.
export async function recordApplied(key:string,attempt:Attempt,store=db):Promise<void> {
  if (attempt.stage !== 'confirmed' && attempt.stage !== 'failed') throw Error('Missing applied result')
  await store.transaction('rw',store.orders,store.attempts,async () => {
    const row = await readOrder(key,store)
    const hash = attempt.txHash
    const old = await store.attempts.get([row.profile,hash])
    if (old) {
      if (old.key !== key || old.digest !== row.digest || old.envelopeXdr !== attempt.envelopeXdr ||
          (!old.imported && ['confirmed','failed'].includes(old.stage) && old.stage !== attempt.stage))
        throw Error('Applied result conflict')
      await store.attempts.update([row.profile,hash],{...toAttempt(attempt),rpcChecked:true,updatedAt:Date.now()})
    } else {
      await append(store,row,attempt,false)
    }
    if (row.status === 'paid' || row.status === 'ready') {
      if (attempt.stage === 'confirmed' && row.txHash !== hash) throw Error('Conflicting settlement')
      return
    }
    // Keep the current reconciliation revision intact when recovering a hash
    // from the marker. Only the final decision selects the winning attempt.
    if (row.status !== 'reconciling')
      await update(store,row,'reconciling',{claim:null,txHash:hash,checkedAt:null})
  })
}

export async function markReady(key:string,txHash:string,bundle:Uint8Array,store=db):Promise<void> {
  await store.transaction('rw',store.orders,store.proofs,store.attempts,async () => {
    let row = await readOrder(key,store)
    if (row.status === 'reconciling') {
      const attempt = await store.attempts.get([row.profile,txHash])
      if (attempt?.key !== key || attempt.digest !== row.digest) throw Error('Proof attempt mismatch')
      row = await update(store,row,'paid',{txHash,reason:null,claim:null})
    }
    if (row.txHash !== txHash || !bundle.length || bundle.length > 20*1024*1024) throw Error('Proof mismatch')
    await store.proofs.put({profile:row.profile,txHash,bundle})
    await update(store,row,'ready',{checkedAt:Date.now()})
  })
}
