/// <reference types="emscripten" />
import { buffer } from 'node:stream/consumers'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { CATALOG as ARRANGEMENT, HISTORICAL_ARRANGEMENT } from '../../packages/stellar/src/deployment'
import { catalog, seedRecordings, seedArrangementStems, seedDefaultStems, type Storage } from '../../apps/workspace-service/src/catalog.ts'

type Sql = Parameters<typeof catalog>[0]
type SeedMode = 'dashboard' | 'studio' | 'studio-archive'
type Snapshot = { data: ArrayBuffer; files: Map<string, Uint8Array> }

const snapshots = new Map<SeedMode, Promise<Snapshot>>()

export function makeAdapter(db: PGlite, connection: Pick<PGlite, 'query' | 'exec'>): Sql {
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.reduce((out, part, i) => out + '$' + i + part)
    return (await connection.query(statement, values)).rows
  }
  query.unsafe = (statement: string) => connection.exec(statement)
  query.file = (path: string) => db.exec(readFileSync(path, 'utf8'))
  if (connection === db) {
    query.begin = (fn: (tx: Sql) => Promise<unknown>) => db.transaction(tx => fn(makeAdapter(db, tx)))
  }
  return query as unknown as Sql
}

function makeStorage(files: Map<string, Uint8Array>): Storage {
  return {
    async put(key, bytes) { files.set(key, bytes instanceof Uint8Array ? bytes : await buffer(bytes)) },
    async get(key) { return files.get(key)! },
    async remove(key) { files.delete(key) },
  }
}

function mountRoutes(db: PGlite, sql: Sql, files: Map<string, Uint8Array>, storage: Storage, mode: SeedMode) {
  const app = catalog(sql, storage, 'http://localhost')
  if (mode === 'studio-archive') {
    const historical = catalog(sql, storage, 'http://localhost', HISTORICAL_ARRANGEMENT)
    app.all('/api/v3/history/*', c => {
      const url = new URL(c.req.url)
      url.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
      return historical.fetch(new Request(url, c.req.raw))
    })
  }
  if (mode !== 'dashboard') {
    const studio = catalog(sql, storage, 'http://localhost', ARRANGEMENT)
    app.all('/api/v3/*', c => {
      const url = new URL(c.req.url)
      url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
      return studio.fetch(new Request(url, c.req.raw))
    })
  }
  return { db, app, sql, files, storage }
}

async function seedSnapshot(mode: SeedMode): Promise<Snapshot> {
  const db = new PGlite()
  const files = new Map<string, Uint8Array>()
  const storage = makeStorage(files)
  const sql = makeAdapter(db, db)
  try {
    await seedDefaultStems(sql, storage)
    if (mode !== 'dashboard') {
      await seedArrangementStems(sql, storage)
    }
    if (mode === 'studio-archive') {
      await seedRecordings(sql, storage, HISTORICAL_ARRANGEMENT, JSON.parse(readFileSync('tests/setup/archived-recordings.json', 'utf8')))
    }
    const dump = await db.dumpDataDir('none')
    return { data: await dump.arrayBuffer(), files }
  } finally {
    await db.close()
  }
}

// Run the actual migrations and parameterized statements in process, without a network socket.
// Snapshot each seeded mode once per worker and clone an isolated PGlite instance per caller.
async function openCatalog(mode: SeedMode) {
  process.env.REVIEW_SIGNING_SEED ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  let pending = snapshots.get(mode)
  if (!pending) {
    pending = seedSnapshot(mode)
    pending.catch(() => { snapshots.delete(mode) })
    snapshots.set(mode, pending)
  }
  const snapshot = await pending
  const db = new PGlite({ loadDataDir: new Blob([snapshot.data]) })
  const files = new Map(snapshot.files)
  const storage = makeStorage(files)
  const sql = makeAdapter(db, db)
  return mountRoutes(db, sql, files, storage, mode)
}

export async function dashboardCatalog() {
  return openCatalog('dashboard')
}

export async function studioCatalog(archive = false) {
  return openCatalog(archive ? 'studio-archive' : 'studio')
}
