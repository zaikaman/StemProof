import type postgres from 'postgres'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { createApi } from '../../receipt-service/src/api.ts'
import { capture } from '../../receipt-service/src/capture.ts'
import { archive } from '../../receipt-service/src/archive.ts'
import { checkBinary } from '../../receipt-service/src/exnode.ts'
import { TESTNET, receiptDeployment } from '../../receipt-service/src/config.ts'
import { workOnce } from '../../receipt-service/src/worker.ts'
import { logMetrics, queueMetrics } from '../../receipt-service/src/logging.ts'
import { delaySeconds } from '../../receipt-service/src/backoff.ts'
import { LEASE_MS, type Job, type Lease, type ReceiptStore } from '../../receipt-service/src/store.ts'
import { verifyDatabaseIdentity, type EnvironmentIdentity } from './config.ts'

const receiptSchemaReady = new WeakMap<postgres.Sql, Promise<void>>()

function ensureReceiptSchema(sql: postgres.Sql): Promise<void> {
  const existing = receiptSchemaReady.get(sql)
  if (existing) return existing
  const pending = (async () => {
    await sql`create table if not exists receipt_jobs(
     profile text, hash text, state text not null, created bigint not null, due bigint not null,
     attempts int not null default 0, ledger int, reason text, lease uuid, expires bigint,
     capture text, bundle text, completed bigint, primary key(profile,hash))`
    await sql`create index if not exists receipt_jobs_due_idx on receipt_jobs (due, expires) where state in ('pending_rpc', 'waiting_archive', 'assembling')`
    await sql`create index if not exists receipt_jobs_observation_idx on receipt_jobs (created) where capture is null and state = 'pending_rpc'`
    await sql`create index if not exists receipt_jobs_lease_idx on receipt_jobs (lease) where lease is not null`
  })().catch((error) => {
    receiptSchemaReady.delete(sql)
    throw error
  })
  receiptSchemaReady.set(sql, pending)
  return pending
}

type ClaimedJob = Job & { lease: string; capture: ReturnType<typeof JSON.parse> | null }

async function claimForProfiles(
  sql: postgres.Sql,
  epochs: readonly string[] | null,
  now: number,
): Promise<ClaimedJob | undefined> {
  if (epochs && epochs.length === 0) return undefined
  const fields = sql`profile,hash as "txHash",state,created::float8,due::float8,attempts,ledger,reason`
  const [row] = await sql<(Job & { lease: string; capture: string | null })[]>`
    update receipt_jobs set lease=${randomUUID()},expires=${now + LEASE_MS},
      state=case when capture is null then 'pending_rpc' else 'assembling' end
    where (profile,hash)=(
      select profile,hash from receipt_jobs
      where (${epochs ? epochs : null}::text[] is null or profile = any(${epochs ?? []}::text[]))
        and state in ('pending_rpc','waiting_archive','assembling')
        and due<=${now}
        and (expires is null or expires<=${now})
      order by due limit 1 for update skip locked
    )
    returning ${fields},lease,capture
  `
  if (row) return { ...row, capture: row.capture ? JSON.parse(row.capture) : null }
}

// Heroku filesystems are ephemeral. Keep captures and job leases in the restricted schema.
export async function receiptStore(sql: postgres.Sql, epoch?: string): Promise<ReceiptStore> {
  await ensureReceiptSchema(sql)
  const fields = sql`profile,hash as "txHash",state,created::float8,due::float8,attempts,ledger,reason`
  const active = (j: Lease, now: number) =>
    sql`profile=${j.profile} and hash=${j.txHash} and lease=${j.lease} and expires>${now}`
  const day = 86400000
  return {
    close() {},
    async queue(profile) {
      const [row] = await sql<{ depth: number; oldest: number | null }[]>`
        select count(*)::int as depth, min(created) filter (where state='pending_rpc')::float8 as oldest
        from receipt_jobs where profile=${profile} and state in ('pending_rpc','waiting_archive','assembling')`
      return row!
    },
    async ready() {
      await sql`select 1 from receipt_jobs limit 1`
      return true
    },
    async cleanup(now) {
      await sql`update receipt_jobs set state='blocked',reason='unobserved',lease=null,expires=null
    where capture is null and state='pending_rpc' and created<=${now - day} and (expires is null or expires<=${now})`
      await sql`delete from receipt_jobs
    where capture is null and state='blocked' and reason='unobserved' and created<=${now - 2 * day}`
    },
    async register(this: ReceiptStore, profile, hash, now) {
      const [row] = await sql<Job[]>`insert into receipt_jobs(profile,hash,state,created,due)
    values(${profile},${hash},'pending_rpc',${now},${now}) on conflict(profile,hash) do update set
    state='pending_rpc',reason=null,created=excluded.created,due=excluded.due,attempts=0
    where receipt_jobs.state='blocked' and receipt_jobs.reason='unobserved' and receipt_jobs.capture is null returning ${fields}`
      const job = row ?? (await this.get(profile, hash))
      if (!job) throw Error('Registration unavailable')
      return job
    },
    async get(profile, hash) {
      const [row] = await sql<
        Job[]
      >`select ${fields} from receipt_jobs where profile=${profile} and hash=${hash}`
      return row
    },
    async bundle(profile, hash) {
      const [row] = await sql<
        { bundle: string }[]
      >`select bundle from receipt_jobs where profile=${profile} and hash=${hash} and state='available'`
      return row?.bundle
    },
    async claim(now) {
      return claimForProfiles(sql, epoch ? [epoch] : null, now)
    },
    async release(j) {
      await sql`update receipt_jobs set lease=null,expires=null,state=case when capture is null then 'pending_rpc' else 'waiting_archive' end where lease=${j.lease}`
    },
    async captured(j, record, now) {
      if (
        j.capture ||
        record.txHash !== j.txHash ||
        !Number.isSafeInteger(record.ledger) ||
        record.ledger < 1
      )
        throw Error('Invalid capture')
      return (
        (
          await sql`update receipt_jobs set lease=null,expires=null,state='waiting_archive',reason=null,
      capture=${JSON.stringify(record)},ledger=${record.ledger},due=${now},attempts=0 where ${active(j, now)}`
        ).count === 1
      )
    },
    async publish(j, bundle, now) {
      if (!j.capture || !bundle) throw Error('Missing proof')
      return (
        (
          await sql`update receipt_jobs set lease=null,expires=null,state='available',reason=null,
      bundle=${bundle},completed=${now} where ${active(j, now)}`
        ).count === 1
      )
    },
    async block(j, reason, now) {
      return (
        (
          await sql`update receipt_jobs set lease=null,expires=null,state='blocked',reason=${reason} where ${active(j, now)}`
        ).count === 1
      )
    },
    async retry(j, reason, now, hint) {
      return (
        (
          await sql`update receipt_jobs set lease=null,expires=null,state=${j.capture ? 'waiting_archive' : 'pending_rpc'},
      reason=${reason},due=${now + 1000 * delaySeconds(j.attempts, hint)},attempts=attempts+1 where ${active(j, now)}`
        ).count === 1
      )
    },
  }
}

type CoordinatorEntry = {
  profile: Readonly<ReturnType<typeof receiptDeployment> & { exnode: string }>
  store: ReceiptStore
  signal: AbortSignal
  identity?: EnvironmentIdentity
}

type ReceiptCoordinator = {
  entries: Map<string, CoordinatorEntry>
  wake: () => void
  ensureRunning: () => void
  checkedIdentities: Map<string, number>
}

const IDENTITY_RECHECK_MS = 60_000
const CLEANUP_INTERVAL_MS = 60_000
const IDLE_POLL_MS = 2_500
const coordinators = new WeakMap<postgres.Sql, ReceiptCoordinator>()

function getCoordinator(sql: postgres.Sql): ReceiptCoordinator {
  const existing = coordinators.get(sql)
  if (existing) return existing
  const entries = new Map<string, CoordinatorEntry>()
  const checkedIdentities = new Map<string, number>()
  let running = false
  let wakeWaiter: (() => void) | null = null
  const wake = () => {
    const fn = wakeWaiter
    if (fn) {
      wakeWaiter = null
      fn()
    }
  }
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      if (entries.size === 0) {
        resolve()
        return
      }
      const id = setTimeout(() => {
        wakeWaiter = null
        resolve()
      }, ms)
      wakeWaiter = () => {
        clearTimeout(id)
        wakeWaiter = null
        resolve()
      }
    })
  const identityKey = (id: EnvironmentIdentity) =>
    `${id.network}:${id.networkId}:${id.databaseLabel}:${id.bucketLabel}`

  async function run() {
    let nextCleanup = 0
    while (entries.size > 0) {
      try {
        const now = Date.now()
        const verifiedKeys = new Set<string>()
        for (const entry of entries.values()) {
          if (!entry.identity || entry.signal.aborted) continue
          const key = identityKey(entry.identity)
          if (verifiedKeys.has(key)) continue
          verifiedKeys.add(key)
          const lastCheck = checkedIdentities.get(key) ?? 0
          if (now - lastCheck >= IDENTITY_RECHECK_MS) {
            await verifyDatabaseIdentity(sql, entry.identity)
            checkedIdentities.set(key, now)
          }
        }
        if (entries.size === 0) break
        if (now >= nextCleanup) {
          const first = entries.values().next().value
          if (first) {
            await first.store.cleanup(now)
            const epochs = [...entries.keys()]
            const rows = await sql<{ profile: string; depth: number; oldest: number | null }[]>`
              select profile, count(*)::int as depth,
                min(created) filter (where state='pending_rpc')::float8 as oldest
              from receipt_jobs
              where profile = any(${epochs}::text[])
                and state in ('pending_rpc','waiting_archive','assembling')
              group by profile
            `
            const byProfile = new Map(rows.map((r) => [r.profile, r]))
            for (const epoch of epochs) {
              const row = byProfile.get(epoch)
              logMetrics(epoch, queueMetrics(row?.depth ?? 0, row?.oldest ?? null, now))
            }
          }
          nextCleanup = now + CLEANUP_INTERVAL_MS
        }
        if (entries.size === 1) {
          const only = entries.values().next().value!
          if (!only.signal.aborted && (await workOnce(only.store, only.profile, { capture, archive }, only.signal))) {
            continue
          }
        } else if (entries.size > 1) {
          const claimed = await claimForProfiles(sql, [...entries.keys()], Date.now())
          if (claimed) {
            const target = entries.get(claimed.profile)
            if (target && !target.signal.aborted) {
              let served = false
              const scopedStore: ReceiptStore = {
                ...target.store,
                async claim() {
                  if (served) return undefined
                  served = true
                  return claimed
                },
              }
              await workOnce(scopedStore, target.profile, { capture, archive }, target.signal)
              continue
            }
            await target?.store.release(claimed)
          }
        }
      } catch {
        console.error('Hosted receipt worker unavailable')
      }
      if (entries.size > 0) await wait(IDLE_POLL_MS)
    }
    running = false
    if (entries.size === 0 && coordinators.get(sql) === coordinator) {
      coordinators.delete(sql)
    }
  }

  const coordinator: ReceiptCoordinator = {
    entries,
    wake,
    checkedIdentities,
    ensureRunning() {
      if (running || entries.size === 0) return
      running = true
      void run()
    },
  }
  coordinators.set(sql, coordinator)
  return coordinator
}

export async function hostedReceipts(
  sql: postgres.Sql,
  origin: string,
  signal: AbortSignal,
  deployment: { profile: string; checkout: string } = TESTNET,
  identity?: EnvironmentIdentity,
) {
  const enrolled = receiptDeployment(deployment.profile)
  if (enrolled.checkout !== deployment.checkout) throw Error('Collector deployment mismatch')
  if (identity) {
    if (identity.network !== enrolled.network) {
      throw Error(`Receipt collector network mismatch: expected ${identity.network}`)
    }
    await verifyDatabaseIdentity(sql, identity)
  }
  const profile = Object.freeze({ ...enrolled, exnode: process.env.EXNODE_PATH ?? resolve('bin/exnode') })
  await checkBinary(profile.exnode, signal)
  const store = await receiptStore(sql, profile.profile)
  const coordinator = getCoordinator(sql)
  if (identity) {
    coordinator.checkedIdentities.set(
      `${identity.network}:${identity.networkId}:${identity.databaseLabel}:${identity.bucketLabel}`,
      Date.now(),
    )
  }
  const notifyingStore: ReceiptStore = {
    ...store,
    async register(profileName, hash, now) {
      const job = await store.register(profileName, hash, now)
      coordinator.wake()
      return job
    },
  }
  if (!signal.aborted) {
    coordinator.entries.set(profile.profile, {
      profile,
      store,
      signal,
      ...(identity ? { identity } : {}),
    })
    const onAbort = () => {
      if (coordinator.entries.get(profile.profile)?.signal === signal) {
        coordinator.entries.delete(profile.profile)
      }
      coordinator.wake()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    coordinator.ensureRunning()
    coordinator.wake()
  }
  return createApi(notifyingStore, profile.profile, [origin], { ready: () => !signal.aborted })
}
