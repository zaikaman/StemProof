/// <reference types="emscripten" />
import { buffer } from 'node:stream/consumers'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { catalog, seedDefaultStems, type Storage } from '../../apps/workspace-service/src/catalog.ts'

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
