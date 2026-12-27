import { test, expect, vi } from 'vitest'
import { database, id, tx, day, bundle, observed, profile } from './fixture.ts'
import { workOnce } from '../src/worker.ts'
import { CollectionError, delaySeconds } from '../src/backoff.ts'
import { LEASE_MS } from '../src/store.ts'
import { feePolicyFor } from '../../../packages/stellar/src/feePolicy.ts'

test('worker counts lost leases, fee deviations and rejected evidence without logging identifiers', async () => {
  const { store } = database()
  const samples: unknown[] = []
  const logger = vi.spyOn(console, 'info').mockImplementation(line => { samples.push(JSON.parse(line)) })
  try {
    store.register(id, tx, 0)
    let now = 0
    const controller = new AbortController()
    const run = () => workOnce(store, profile, {
      capture: async () => {
        // The first result arrives after its lease expired. Only the next capture counts.
        if (!now) now = LEASE_MS
        return { ...observed, feeStroops: String(feePolicyFor(profile.network).maxCombinedFeeStroops + 1n) }
      },
      archive: async () => '{}',
    }, controller.signal, () => now)
    await run()
    await run()
    await run()
    const labels = { network: profile.network, epoch: id }
    expect(samples).toEqual([
      { ...labels, leaseConflicts: 1 },
      { ...labels, feeDeviations: 1 },
      { ...labels, verificationErrors: 1 },
    ])
    expect(store.get(id, tx)?.state).toBe('blocked')
  } finally {
    logger.mockRestore()
  }
})

test('restart after registration, checkpoint delay, throttling, atomic publication and retention', async () => {
  const { store, open } = database()
  let time = 0
  store.register(id, tx, time)
  store.close()
  const db = open()
  let polls = 0
  let archives = 0
  const run = () => workOnce(db, profile, {
    capture: async () => ++polls === 1 ? null : observed,
    archive: async () => {
      if (++archives === 1) throw new CollectionError('checkpoint')
      if (archives === 2) throw new CollectionError('throttled', 300)
      return bundle
    },
  }, new AbortController().signal, () => time)
  await run()
  expect(db.get(id, tx)).toMatchObject({state:'pending_rpc',due:5000})
  time += 5000
  await run()
  expect(db.get(id, tx)).toMatchObject({state:'waiting_archive',ledger:observed.ledger})
  await run()
  expect(db.get(id, tx)?.reason).toBe('checkpoint')
  time += 5000
  await run()
  expect(db.get(id, tx)?.due).toBe(time + 300000)
  time += 299999
  expect(await run()).toBe(false)
  time++
  await run()
  expect(db.get(id, tx)?.state).toBe('available')
  const downloaded = db.bundle(id, tx)
  expect(downloaded).toEqual(bundle)
  db.cleanup(time + 14 * day - 1)
  expect(db.get(id, tx)).toBeDefined()
  db.cleanup(time + 14 * day)
  expect(db.get(id, tx)).toBeUndefined()
  expect(downloaded).toEqual(bundle)
  expect(db.register(id, tx, time+14*day).state).toBe('pending_rpc')
  expect(delaySeconds(100)).toBe(120)
})

test('expired and cancelled leases cannot publish over restarted workers or leak partial output', async () => {
  const { store, open } = database()
  store.register(id, tx, 0)
  store.captured(store.claim(0)!, observed, 0)
  const first = store.claim(0)!
  expect(store.get(id, tx)?.state).toBe('assembling')
  const second = open()
  expect(second.claim(LEASE_MS - 1)).toBeUndefined()
  const replacement = second.claim(LEASE_MS)!
  expect(store.publish(first, bundle, LEASE_MS)).toBe(false)
  expect(second.bundle(id, tx)).toBeUndefined()
  second.release(replacement)
  const abort = new AbortController()
  await workOnce(second, profile, {
    capture: async () => { throw new Error('must reuse capture') },
    archive: async () => { abort.abort(); return bundle }
  }, abort.signal, () => LEASE_MS)
  expect(second.bundle(id, tx)).toBeUndefined()
  expect(second.publish(second.claim(LEASE_MS)!, bundle, LEASE_MS)).toBe(true)
  expect(store.block(first, 'failed', LEASE_MS)).toBe(false)
  expect(store.get(id,tx)?.state).toBe('available')
})

test('unobserved at 24h, removed at 48h, saved metadata survives both', () => {
  const { store } = database()
  store.register(id, tx, 0)
  store.captured(store.claim(0)!, observed, 0)
  const missing = '0'.repeat(64)
  store.register(id, missing, 0)
  store.cleanup(day - 1)
  expect(store.get(id, missing)?.state).toBe('pending_rpc')
  store.cleanup(day)
  expect(store.get(id, missing)?.reason).toBe('unobserved')
  store.cleanup(day * 2)
  expect(store.get(id, missing)).toBeUndefined()
  expect(store.get(id, tx)?.ledger).toBe(observed.ledger)
  expect(store.claim(day * 2)?.capture).toEqual(observed)
})

test('permanent contradictions block, transient failures redact, malformed output stays unavailable', async () => {
  const { store } = database()
  store.register(id,tx,0)
  let time = 0
  const run = (error?: Error) => workOnce(store,profile,{
    capture: async () => { if (error) throw error; return observed },
    archive: async () => '{}'
  },new AbortController().signal,()=>time)
  await run(new Error('credential-canary'))
  expect(store.get(id,tx)?.reason).toBe('unavailable')
  time += 5000
  await run()
  await run()
  expect(store.bundle(id,tx)).toBeUndefined()
  expect(store.get(id,tx)?.state).toBe('blocked')
  const other = '1'.repeat(64)
  store.register(id,other,time)
  await run(new CollectionError('unrelated'))
  expect(store.get(id,other)?.reason).toBe('unrelated')
})

test('an archive from a different ledger cannot be published after restart', async () => {
  const {store,open} = database()
  store.register(id,tx,0)
  store.captured(store.claim(0)!,{...observed,ledger:observed.ledger + 1},0)
  store.close()
  const db = open()
  await workOnce(db,profile,{capture:async () => null,archive:async () => bundle},
    new AbortController().signal,() => 1)
  expect(db.get(id,tx)?.state).toBe('blocked')
  expect(db.bundle(id,tx)).toBeUndefined()
})
