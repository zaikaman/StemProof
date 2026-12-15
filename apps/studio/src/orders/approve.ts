import { inspect, resolveProfile, type Candidate, type Wallet } from '@stemproof/stellar'
import { db } from './db'
import { append, readOrder, update } from './journal'
import { cancel, claim, owned } from './lock'

export async function approve(key:string,review:Candidate,wallet:Pick<Wallet,'account'|'sign'>,store=db):Promise<string> {
  const token = await claim(key,review,store)
  try {
    const row = await readOrder(key,store)
    const candidate = owned(row,token)
    if (wallet.account !== row.purchase.payer) throw Error('Wrong payer')
    const profile = resolveProfile(row.profile)
    inspect(row.purchase,candidate.envelopeXdr,profile,false,candidate)
    const envelopeXdr = await wallet.sign(candidate.envelopeXdr)
    await store.transaction('rw',store.orders,store.attempts,async () => {
      const current = await readOrder(key,store)
      const reviewed = owned(current,token)
      if (wallet.account !== current.purchase.payer || current.status !== 'awaiting_wallet')
        throw Error('Stale wallet response')
      const {txHash,sequence,minTime,maxTime} = inspect(current.purchase,envelopeXdr,profile,true,reviewed)
      await append(store,current,{txHash,sequence,minTime,maxTime,envelopeXdr,stage:'signed_unsent',
        ledger:null,resultXdr:null,resultMetaXdr:null,feeStroops:null},false)
      await update(store,current,'signed_unsent',{txHash})
    })
    return token
  } catch (error) {
    await cancel(key,store,token)
    throw error
  }
}
