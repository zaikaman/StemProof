import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Capture } from './capture.ts'
import { CollectionError, delaySeconds, type Permanent, type Temporary } from './backoff.ts'
import { cleanup } from './retention.ts'

export type State = 'pending_rpc' | 'waiting_archive' | 'assembling' | 'available' | 'blocked'
export type Job = {
  profile: string
  txHash: string
  state: State
  created: number
  due: number
  attempts: number
  ledger: number | null
  reason: string | null
}
export type Lease = Job & { lease: string, capture: Capture | null }
export const LEASE_MS = 180_000
export const MAX_BUNDLE = 20 * 1024 * 1024
const columns = 'profile,txHash,state,created,due,attempts,ledger,reason'
const migration = readFileSync(new URL('./migrations/001_jobs.sql', import.meta.url), 'utf8')

export class Store {
  readonly #db: DatabaseSync

  constructor(directory: string) {
    const db = this.#db = new DatabaseSync(join(directory, 'receipts.sqlite'))
    try {
      db.exec('PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
      const version = db.prepare('PRAGMA user_version').get()?.user_version
      if (version !== 0 && version !== 1) throw new Error('Unsupported collector database')
      // Prove write access even when the schema already exists.
      db.exec('BEGIN IMMEDIATE;' + migration + 'COMMIT;')
    } catch (error) {
      db.close()
      throw error
    }
  }

  close() {
    if (this.#db.isOpen) this.#db.close()
  }

  ready() {
    return this.#db.prepare('SELECT 1 FROM jobs LIMIT 1').all().length <= 1
  }

  cleanup(now: number) {
    cleanup(this.#db, now)
  }

  get(profile: string, txHash: string): Job | undefined {
    return this.#db.prepare(`SELECT ${columns} FROM jobs WHERE profile=? AND txHash=?`)
      .get(profile, txHash) as Job | undefined
  }

  bundle(profile: string, txHash: string) {
    return this.#db.prepare("SELECT bundle FROM jobs WHERE profile=? AND txHash=? AND state='available'")
      .get(profile, txHash)?.bundle as string | undefined
  }

  register(profile: string, txHash: string, now: number): Job {
    // Acknowledgements follow COMMIT. A duplicate can't move a deadline or
    // displace an outstanding lease, saved capture, blocked result or completion.
    const db = this.#db
    db.exec('BEGIN IMMEDIATE')
    try {
      this.cleanup(now)
      db.prepare(`INSERT INTO jobs(profile,txHash,state,created,due)
        VALUES(?,?,'pending_rpc',?,?)
        ON CONFLICT(profile,txHash) DO UPDATE SET state='pending_rpc',
          created=excluded.created, due=excluded.due, attempts=0, reason=NULL
        WHERE jobs.state='blocked' AND jobs.reason='unobserved' AND jobs.capture IS NULL`)
        .run(profile, txHash, now, now)
      const job = this.get(profile, txHash)!
      db.exec('COMMIT')
      return job
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  claim(now: number): Lease | undefined {
    const row = this.#db.prepare(`UPDATE jobs SET lease=?, expires=?,
      state=CASE WHEN capture IS NULL THEN 'pending_rpc' ELSE 'assembling' END
      WHERE rowid = (SELECT rowid FROM jobs
        WHERE state IN ('pending_rpc','waiting_archive','assembling')
        AND due <= ? AND (expires IS NULL OR expires <= ?)
        ORDER BY due,rowid LIMIT 1)
      RETURNING ${columns},lease,capture`).get(randomUUID(), now + LEASE_MS, now, now) as
        (Job & { lease:string, capture:string|null }) | undefined
    if (!row) return
    return { ...row, capture: row.capture ? JSON.parse(row.capture) as Capture : null }
  }

  // Only the current claimant may finish a job. A killed process loses its token
  // when the lease expires. The token also fences late asynchronous completions.
  #finish(job: Lease, now: number, set: string, ...values: SQLInputValue[]) {
    return this.#db.prepare(`UPDATE jobs SET lease=NULL,expires=NULL,${set}
      WHERE profile=? AND txHash=? AND lease=? AND expires>?`)
      .run(...values, job.profile, job.txHash, job.lease, now).changes === 1
  }

  release(job: Lease) {
    this.#db.prepare(`UPDATE jobs SET lease=NULL,expires=NULL,
        state=CASE WHEN capture IS NULL THEN 'pending_rpc' ELSE 'waiting_archive' END
      WHERE profile=? AND txHash=? AND lease=?`).run(job.profile,job.txHash,job.lease)
  }

  captured(job: Lease, record: Capture, now: number) {
    if (job.capture || record.txHash !== job.txHash || !Number.isInteger(record.ledger) ||
        record.ledger < 1 || record.ledger > 0xffffffff) throw new CollectionError('contradiction')
    return this.#finish(job, now, "state='waiting_archive',reason=NULL,capture=?,ledger=?,due=?,attempts=0",
      JSON.stringify(record), record.ledger, now)
  }

  publish(job: Lease, bundle: string, now: number) {
    if (!job.capture || !bundle || Buffer.byteLength(bundle) > MAX_BUNDLE) throw new CollectionError('unsupported')
    return this.#finish(job, now, "state='available',reason=NULL,bundle=?,completed=?", bundle, now)
  }

  block(job: Lease, reason: Permanent, now: number) {
    return this.#finish(job, now, "state='blocked',reason=?", reason)
  }

  retry(job: Lease, reason: Temporary | null, now: number, hint?: number) {
    const due = now + 1000 * delaySeconds(job.attempts, hint)
    return this.#finish(job, now, 'state=?,reason=?,due=?,attempts=attempts+1',
      job.capture ? 'waiting_archive' : 'pending_rpc', reason, due)
  }
}

// Hosted stores can persist leases and responses asynchronously.
export type ReceiptStore = {
  [K in keyof Store]: (...args: Parameters<Store[K]>) => ReturnType<Store[K]> | Promise<ReturnType<Store[K]>>
}
