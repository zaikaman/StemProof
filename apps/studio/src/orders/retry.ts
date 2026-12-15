import { resolveProfile, simulate, type Candidate, type SignedOrder } from '@stemproof/stellar'
import { db } from './db'
import { readOrder, update } from './journal'
import { reconcile } from './reconcile'
import { checkBounds } from './lock'

export async function retry(key:string,revalidate:(order:SignedOrder)=>void|Promise<void>,store=db):Promise<Candidate> {
  const previous = await readOrder(key,store)
  if (previous.status !== 'failed') throw Error('Resolve payment before retry')
  const row = await reconcile(key,async () => null,store)
  if (row.status !== 'failed') throw Error('Payment retry blocked')
  const {profile,purchase,privateTerms} = row
  await revalidate({profile,purchase,privateTerms})
  const candidate = await simulate(purchase,row.digest,resolveProfile(profile))
  await store.transaction('rw',store.orders,store.attempts,async () => {
    const current = await readOrder(key,store)
    if (current.revision !== row.revision || current.status !== 'failed' ||
        await store.attempts.get([profile,candidate.txHash])) throw Error('Stale retry')
    checkBounds(current,candidate)
    await update(store,current,'approval',{candidate,reason:null})
  })
  return candidate
}
