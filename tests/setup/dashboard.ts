/// <reference types="emscripten" />
import { buffer } from 'node:stream/consumers'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { ARRANGEMENT, HISTORICAL_ARRANGEMENT } from '../../packages/stellar/src/deployment'
import { catalog, seedRecordings, seedArrangementStems, seedDefaultStems, type Storage } from '../../apps/workspace-service/src/catalog.ts'

// Run the actual migrations and parameterized statements in process, without a network socket.
export async function dashboardCatalog() {
  process.env.REVIEW_SIGNING_SEED ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  const db = new PGlite()
  type Sql = Parameters<typeof catalog>[0]
  function adapter(connection: Pick<PGlite, 'query'>) {
    const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const statement = strings.reduce((out, part, i) => out + '$' + i + part)
      return (await connection.query(statement, values)).rows
    }
    query.file = (path: string) => db.exec(readFileSync(path, 'utf8'))
    query.begin = (fn: (tx: Sql) => Promise<unknown>) => db.transaction(tx => fn(adapter(tx)))
    return query as unknown as Sql
  }
  const files = new Map<string, Uint8Array>()
  const storage: Storage = {
    async put(key, bytes) { files.set(key, bytes instanceof Uint8Array ? bytes : await buffer(bytes)) },
    async get(key) { return files.get(key)! },
    async remove(key) { files.delete(key) },
  }
  const sql = adapter(db)
  await seedDefaultStems(sql, storage)
  const app = catalog(sql, storage, 'http://localhost')
  return { db, app, sql, files, storage }
}

export async function studioCatalog(archive = false) {
  const {db, app, sql, files, storage} = await dashboardCatalog()
  await seedArrangementStems(sql, storage)
  if (archive) {
    await seedRecordings(sql, storage, HISTORICAL_ARRANGEMENT, JSON.parse(readFileSync('tests/setup/archived-recordings.json', 'utf8')))
    const historical = catalog(sql, storage, 'http://localhost', HISTORICAL_ARRANGEMENT)
    app.all('/api/v3/history/*', c => {
      const url = new URL(c.req.url)
      url.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
      return historical.fetch(new Request(url, c.req.raw))
    })
  }
  const studio = catalog(sql, storage, 'http://localhost', ARRANGEMENT)
  app.all('/api/v3/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
    return studio.fetch(new Request(url, c.req.raw))
  })
  return { db, app, sql, files, storage }
}
