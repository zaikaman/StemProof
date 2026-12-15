import { broadcast, inspect, marker, resolveProfile } from '@stemproof/stellar'
import { db, type StudioDB } from './db'
import { readOrder, update } from './journal'
import { owned } from './lock'

export interface Registration {profile:string,txHash:string,state:string}
export type Register = (profile:string,txHash:string) => Promise<Registration>

async function checkpoint(key:string,token:string,store:StudioDB) {
  const row = await readOrder(key,store)
  const candidate = owned(row,token)
  if (row.txHash !== candidate.txHash || !['registered','signed_unsent'].includes(row.status))
    throw Error('No pending approval')
  const attempt = await store.attempts.get([row.profile,row.txHash])
  if (!attempt || attempt.imported || attempt.stage !== 'signed_unsent' || attempt.key !== key ||
      attempt.digest !== row.digest || attempt.sequence !== candidate.sequence ||
      attempt.minTime !== candidate.minTime || attempt.maxTime !== candidate.maxTime || attempt.sendStartedAt !== null)
    throw Error('Sending disabled')
  const profile = resolveProfile(row.profile)
  inspect(row.purchase,attempt.envelopeXdr,profile,true,candidate)
  return {row,attempt,profile}
}

export async function submit(key:string, token:string, register:Register, store=db, guard?:()=>void):Promise<void> {
  const {row,attempt} = await checkpoint(key,token,store)
  const ref:[string,string] = [row.profile,attempt.txHash]
  let ack:Registration
  try {
    ack = await register(...ref)
    if (ack.profile !== row.profile || ack.txHash !== attempt.txHash) throw Error('Invalid registration')
  } catch (error) {
    await store.transaction('rw',store.orders,async () => {
      const current = await readOrder(key,store)
      if (current.claim === token) await update(store,current,current.status,
        {claim:null,checkedAt:null,reason:'Registration unavailable. Payment unsent.'})
    })
    throw error
  }

  // Registration can outlive the simulation. A different device may have
  // settled this order in the meantime. Never send on an inconclusive read.
  const result = ack.state === 'pending_rpc' ? await marker(row,row.digest) : null
  const clear = result?.state === 'absent' && result.closeTime < Number(attempt.maxTime)
  await store.transaction('rw',store.orders,store.attempts,async () => {
    const current = await readOrder(key,store)
    if (current.claim !== token) throw Error('Approval superseded')
    if (!clear) {
      await update(store,current,'reconciling',{claim:null,reason:'Check the original settlement before continuing.'})
      return
    }
    await checkpoint(key,token,store)
    await store.attempts.update(ref,{registeredAt:Date.now(),updatedAt:Date.now()})
    await update(store,current,'registered',{reason:null})
  })
  if (!clear) throw Error('Reconcile before sending')

  // Once this transaction commits, even a crash before the RPC call is an
  // ambiguous send. No second callback may acquire this envelope.
  const {profile,attempt:signed} = await store.transaction('rw',store.orders,store.attempts,async () => {
    const current = await checkpoint(key,token,store)
    guard?.()
    if (current.row.status !== 'registered' || !current.attempt.registeredAt) throw Error('Missing registration')
    await store.attempts.update(ref,{stage:'send_started',sendStartedAt:Date.now(),updatedAt:Date.now()})
    await update(store,current.row,'pending',{claim:null})
    return current
  })
  try {
    guard?.()
    await broadcast(profile,signed.envelopeXdr)
  } catch (error) {
    await store.transaction('rw',store.orders,async () => {
      const current = await readOrder(key,store)
      if (current.status === 'pending' && current.txHash === signed.txHash)
        await update(store,current,'reconciling',{reason:'Unknown submission outcome'})
    })
    throw error
  }
}
