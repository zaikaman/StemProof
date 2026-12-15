import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Candidate, SignedOrder } from '@stemproof/stellar'
import { StudioDB, db as currentStore, selectPrincipal } from './db'
import { getAttempts, mergeAttempts, markReady, saveOrder, toAttempt } from './journal'
import { approve } from './approve'
import { cancel, resume } from './lock'
import { submit } from './submit'
import { reconcile } from './reconcile'
import { retry } from './retry'
import { transition } from './state'

const checkMarker = vi.hoisted(() => vi.fn())
const send = vi.hoisted(() => vi.fn())
const simulate = vi.hoisted(() => vi.fn())
vi.mock('@stemproof/stellar', () => ({
  resolveProfile: (profile: string) => profile,
  inspect: (_purchase: unknown, xdr: string, _profile: unknown, signed: boolean, candidate: Candidate) => {
    if (xdr !== (signed ? 'signed' : 'unsigned')) throw new Error('changed')
    return candidate
  },
  marker: checkMarker,
  lookup: async () => null,
  broadcast: send,
  simulate,
}))
const digest = '11'.repeat(32)
const txHash = '22'.repeat(32)
const profile = 'test'
const order = { profile, purchase: { checkout: 'C', payer: 'G', orderId: 'id',
  items: Array.from({length:3}, () => ({acceptBefore: '9999999999'})) }, privateTerms: [] } as unknown as SignedOrder
const wallet = { account: 'G', sign: async () => 'signed' }
const registration = { profile, txHash, state:'pending_rpc' }
const register = async () => registration
let db: StudioDB, key: string, candidate: Candidate

beforeEach(async () => {
  checkMarker.mockReset().mockImplementation(async () =>
    ({ state: 'absent', closeTime: Math.floor(Date.now() / 1000) }))
  send.mockReset()
  db = new StudioDB(crypto.randomUUID())
  key = (await saveOrder(order,digest,db)).key
  const now = Math.floor(Date.now()/1000)
  candidate = { profile, txHash, digest, sequence: '1', feeStroops:'100', fresh:[false,false,false],
    minTime: String(now-1), maxTime:String(now+100), envelopeXdr:'unsigned' }
})
afterEach(async () => { vi.useRealTimers(); await db.delete() })

test('switching accounts isolates drafts and journals without migrating local work', async () => {
  const first = crypto.randomUUID(), second = crypto.randomUUID()
  try {
    selectPrincipal(first)
    await currentStore.projects.put({ key, profile, updatedAt: Date.now(), data: { digest } })
    await saveOrder(order, digest, currentStore)
    for (const account of [second, '']) {
      selectPrincipal(account)
      expect(await currentStore.projects.get(key)).toBeUndefined()
      expect(await currentStore.orders.get(key)).toBeUndefined()
    }
    selectPrincipal(first)
    expect((await currentStore.projects.get(key))?.data).toEqual({ digest })
    expect((await currentStore.orders.get(key))?.digest).toBe(digest)
  } finally {
    selectPrincipal('')
    for (const id of [first, second]) await Dexie.delete('stemproof-studio-' + id)
  }
})

function reopen() {
  db.close()
  db = new StudioDB(db.name)
}

test('schema upgrade retains projects and separates network epochs', async () => {
  const legacy = new Dexie(crypto.randomUUID())
  legacy.version(1).stores({projects:'key,profile,updatedAt',sources:'digest'})
  await legacy.table('projects').add({key:'p',profile,data:1,updatedAt:1})
  legacy.close()
  const upgraded = new StudioDB(legacy.name)
  expect((await upgraded.projects.get('p'))?.data).toBe(1)
  await saveOrder(order,digest,upgraded)
  await saveOrder({...order,profile:'other'},digest,upgraded)
  expect(await upgraded.orders.count()).toBe(2)
  await upgraded.delete()
})

test('wallet cancellation keeps approval, superseded callbacks cannot save', async () => {
  await expect(approve(key,candidate,{...wallet, sign:async () => {throw Error('cancelled')}},db)).rejects.toThrow('cancelled')
  expect((await db.orders.get(key))?.status).toBe('approval')
  const other = new StudioDB(db.name)
  await expect(approve(key,candidate,{...wallet,sign:async () => {
    expect((await other.orders.get(key))?.candidate?.txHash).toBe(txHash)
    await expect(approve(key,candidate,wallet,other)).rejects.toThrow()
    await cancel(key,other)
    return 'signed'
  }},db)).rejects.toThrow()
  other.close()
  expect(await getAttempts(key,db)).toEqual([])
  expect(send).not.toHaveBeenCalled()
})

test('reopen before signature reconciles orphaned claim, late wallet reply is stale', async () => {
  const other = new StudioDB(db.name)
  await expect(approve(key,candidate,{...wallet,sign:async () => {
    expect((await reconcile(key,register,other)).status).toBe('approval')
    return 'signed'
  }},db)).rejects.toThrow()
  other.close()
  expect(await getAttempts(key,db)).toEqual([])
})

test('quota failures leave no partially signed journal or send', async () => {
  db.attempts.hook('creating', () => { throw new DOMException('quota','QuotaExceededError') })
  await expect(approve(key,candidate,wallet,db)).rejects.toThrow()
  expect(await getAttempts(key,db)).toEqual([])
  expect(send).not.toHaveBeenCalled()
})

test('lost acknowledgement requires deliberate resume, then one durable send despite interruption', async () => {
  const token = await approve(key,candidate,wallet,db)
  await expect(submit(key,token,async () => {
    expect((await db.orders.get(key))?.status).toBe('signed_unsent')
    throw Error('lost')
  },db)).rejects.toThrow('lost')
  reopen()
  await expect(resume(key,db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
  const status = vi.fn(register)
  expect((await reconcile(key,status,db)).status).toBe('registered')
  expect(status).toHaveBeenCalledWith(profile,txHash)
  const next = await resume(key,db)
  send.mockImplementation(async () => {
    expect((await getAttempts(key,db))[0]?.stage).toBe('send_started')
    throw Error('disconnected')
  })
  const results = await Promise.allSettled([submit(key,next,register,db),submit(key,next,register,db)])
  expect(results.every(r => r.status === 'rejected')).toBe(true)
  expect(send).toHaveBeenCalledTimes(1)
  reopen()
  expect((await reconcile(key,status,db)).status).toBe('reconciling')
  await expect(approve(key,candidate,wallet,db)).rejects.toThrow()
  await expect(resume(key,db)).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(1)
})

test('never send after changed registration, known invocation or expiry while waiting', async () => {
  vi.useFakeTimers({toFake:['Date']})
  const token = await approve(key,candidate,wallet,db)
  await expect(submit(key,token,async () => ({...registration,txHash:'other'}),db)).rejects.toThrow()
  await reconcile(key,register,db)
  await expect(submit(key,await resume(key,db),async () => {
    vi.setSystemTime(Date.now()+101_000)
    return registration
  },db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

test('previously observed registration cannot authorize a broadcast', async () => {
  const token = await approve(key,candidate,wallet,db)
  await expect(submit(key,token,async () => ({...registration,state:'available'}),db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
  expect((await db.orders.get(key))?.status).toBe('reconciling')
})

test('atomic import cannot overwrite attempts or authorize a broadcast', async () => {
  await approve(key,candidate,wallet,db)
  const attempt = toAttempt((await getAttempts(key,db))[0]!)
  await expect(mergeAttempts(order,digest,[{...attempt,txHash:'44'.repeat(32)},{...attempt,sequence:'2'}],db)).rejects.toThrow()
  expect(await getAttempts(key,db)).toHaveLength(1)
  await db.delete()
  db = new StudioDB(crypto.randomUUID())
  await mergeAttempts(order,digest,[attempt],db)
  await mergeAttempts(order,digest,[attempt],db)
  expect(await getAttempts(key,db)).toHaveLength(1)
  await reconcile(key,register,db)
  await expect(resume(key,db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

test('settled states never regress', () => {
  expect(transition('draft','collecting')).toBe('collecting')
  expect(transition('collecting','approval')).toBe('approval')
  expect(() => transition('paid','approval')).toThrow()
  expect(() => transition('ready','failed')).toThrow()
  expect(() => transition('registered','ready')).toThrow()
})

test('a crash before durable send_started cannot leak a broadcast', async () => {
  const token = await approve(key,candidate,wallet,db)
  db.orders.hook('updating', changes => {
    if ('status' in changes && changes.status === 'pending') throw Error('storage failure')
  })
  await expect(submit(key,token,register,db)).rejects.toThrow('storage failure')
  reopen()
  expect((await db.orders.get(key))?.status).toBe('registered')
  expect((await getAttempts(key,db))[0]?.stage).toBe('signed_unsent')
  expect(send).not.toHaveBeenCalled()
  await expect(resume(key,db)).rejects.toThrow()
})

test('retry requires ledger expiry, unchanged consent and fresh explicit approval', async () => {
  vi.useFakeTimers({toFake:['Date']})
  await approve(key,candidate,wallet,db)
  const revalidate = vi.fn()
  await expect(retry(key,revalidate,db)).rejects.toThrow()
  vi.setSystemTime(Date.now()+101_000)
  expect((await reconcile(key,register,db)).status).toBe('failed')
  await expect(retry(key,() => {throw Error('changed grants')},db)).rejects.toThrow('changed grants')
  const revised = {...candidate,txHash:'33'.repeat(32),maxTime:String(Number(candidate.maxTime)+100)}
  simulate.mockResolvedValueOnce(revised)
  expect(await retry(key,revalidate,db)).toEqual(revised)
  expect(revalidate).toHaveBeenCalledWith(order)
  expect((await db.orders.get(key))?.status).toBe('approval')
  expect(await getAttempts(key,db)).toHaveLength(1)
  expect(send).not.toHaveBeenCalled()
})

test('altered wallet body, wrong account and grant deadline block signing or sending', async () => {
  await expect(approve(key,candidate,{...wallet,sign:async ()=>'tampered'},db)).rejects.toThrow('changed')
  const sign = vi.fn(wallet.sign)
  await expect(approve(key,candidate,{account:'other',sign},db)).rejects.toThrow()
  await expect(approve(key,{...candidate,maxTime:'9999999999'},{...wallet,sign},db)).rejects.toThrow()
  expect(sign).not.toHaveBeenCalled()
  expect(await getAttempts(key,db)).toHaveLength(0)
  expect(send).not.toHaveBeenCalled()
})

test.each(['unknown', 'conflict', 'matching'])('a %s marker after registration blocks both tabs', async state => {
  const other = new StudioDB(db.name)
  try {
    const token = await approve(key,candidate,wallet,db)
    checkMarker.mockResolvedValue({state,ledger:1})
    const results = await Promise.allSettled([db,other].map(store => submit(key,token,register,store)))
    expect(results.every(result => result.status === 'rejected')).toBe(true)
    expect((await db.orders.get(key))?.status).toBe('reconciling')
    expect(send).not.toHaveBeenCalled()
  } finally { other.close() }
})

test('a stale proof cannot promote a different attempt on restart', async () => {
  await approve(key,candidate,wallet,db)
  reopen()
  checkMarker.mockResolvedValue({state:'unknown'})
  expect((await reconcile(key,register,db)).status).toBe('reconciling')
  await expect(markReady(key,'33'.repeat(32),new Uint8Array([1]),db)).rejects.toThrow()
  expect(await db.proofs.count()).toBe(0)
  await expect(resume(key,db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

test('losing the active wallet during the final marker read cancels handoff', async () => {
  const token = await approve(key,candidate,wallet,db)
  let active = true
  checkMarker.mockImplementationOnce(async () => {
    active = false
    return {state:'absent',closeTime:Math.floor(Date.now()/1000)}
  })
  await expect(submit(key,token,register,db,() => {
    if (!active) throw Error('Wallet changed')
  })).rejects.toThrow('Wallet changed')
  expect(send).not.toHaveBeenCalled()
  expect((await getAttempts(key,db))[0]?.stage).toBe('signed_unsent')
})

test('changed durable attempt identity cannot reach the network', async () => {
  const token = await approve(key,candidate,wallet,db)
  await db.attempts.update([profile,txHash],{digest:'33'.repeat(32)})
  await expect(submit(key,token,register,db)).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})
