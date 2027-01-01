import { execFile, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import postgres from 'postgres'
import type { Storage } from '../src/catalog.ts'
import {
  defaultBaseSchemaPaths,
  runAdditiveMigrations,
  type MigrationRunResult,
  type MigrationTarget,
} from '../src/migrations/runner.ts'

const execFileAsync = promisify(execFile)

async function findLocalPgServerDir(): Promise<string | null> {
  const candidates: string[] = []
  if (process.env.PG_BIN_DIR) candidates.push(process.env.PG_BIN_DIR)
  const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  const pgRoot = join(programFiles, 'PostgreSQL')
  if (existsSync(pgRoot)) {
    const entries = await readdir(pgRoot, { withFileTypes: true })
    const versions = entries
      .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
      .map((e) => Number(e.name))
      .sort((a, b) => b - a)
    for (const v of versions) {
      candidates.push(join(pgRoot, String(v), 'bin'))
    }
  }
  const ext = process.platform === 'win32' ? '.exe' : ''
  for (const binDir of candidates) {
    const shareBki = resolve(binDir, '..', 'share', 'postgres.bki')
    if (
      existsSync(join(binDir, 'initdb' + ext)) &&
      existsSync(join(binDir, 'pg_ctl' + ext)) &&
      existsSync(shareBki)
    ) {
      return binDir
    }
  }
  return null
}

async function allocateLoopbackPort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => {
        if (err) reject(err)
        else if (!port || port === 5432) reject(new Error('Failed to allocate disposable port'))
        else resolvePort(port)
      })
    })
  })
}

export interface DisposablePostgres {
  sql: postgres.Sql
  port: number
  password: string
  dataDir: string
  databaseUrl: string
  createIsolatedSchema(): Promise<{ sql: postgres.Sql; schema: string; cleanup(): Promise<void> }>
  applySchemas(targetSql?: postgres.Sql): Promise<void>
  stop(): Promise<void>
}

export interface DisposableCluster extends DisposablePostgres {
  target: MigrationTarget
  databaseName: 'testnet_db' | 'mainnet_db'
  migratorRole: string
  runtimeRole: string
  migratorUrl: string
  runtimeUrl: string
  migratorSql: postgres.Sql
  runtimeSql: postgres.Sql
  applyBaseAndMigrations(migrationsDir?: string): Promise<MigrationRunResult>
}

export interface DualDisposablePostgres {
  testnet: DisposableCluster
  mainnet: DisposableCluster
  stop(): Promise<void>
}

interface StartPgOptions {
  dockerOnly?: boolean
  tempPrefix?: string
  databaseName?: string
}

async function startDisposablePostgresInternal(
  options: StartPgOptions = {},
): Promise<DisposablePostgres> {
  const { dockerOnly = false, tempPrefix = 'stemproof-pg-', databaseName = 'postgres' } = options
  const localBin = dockerOnly ? null : await findLocalPgServerDir()
  const port = await allocateLoopbackPort()
  const password = randomBytes(16).toString('hex')
  let stopBackend: () => Promise<void>
  let dataDir = ''

  if (localBin) {
    const ext = process.platform === 'win32' ? '.exe' : ''
    const initdb = join(localBin, 'initdb' + ext)
    const pgCtl = join(localBin, 'pg_ctl' + ext)
    dataDir = await mkdtemp(join(tmpdir(), tempPrefix))
    const pwFile = join(tmpdir(), `${tempPrefix}pw-${randomUUID()}.txt`)
    const logFile = join(dataDir, 'postgres.log')
    let started = false
    try {
      await writeFile(pwFile, password + '\n', { mode: 0o600 })
      await execFileAsync(initdb, [
        '-D',
        dataDir,
        '-U',
        'postgres',
        '--auth=scram-sha-256',
        '--pwfile=' + pwFile,
        '-E',
        'UTF8',
        '--no-locale',
      ])
    } finally {
      await rm(pwFile, { force: true })
    }
    try {
      // PostgreSQL can inherit execFile's pipes on Windows and keep them
      // open for the lifetime of the server. Wait only for pg_ctl.
      await new Promise<void>((resolve, reject) => {
        const ctl = spawn(pgCtl, [
          '-D',
          dataDir,
          '-o',
          `-h 127.0.0.1 -p ${port} -k ${dataDir}`,
          '-l',
          logFile,
          '-w',
          'start',
        ], { stdio: 'ignore', windowsHide: true })
        ctl.once('error', reject)
        ctl.once('exit', code => code === 0 ? resolve() : reject(Error('pg_ctl failed with code ' + code)))
      })
      started = true
    } catch (error) {
      await rm(dataDir, { recursive: true, force: true })
      throw error
    }
    stopBackend = async () => {
      if (started) {
        await execFileAsync(pgCtl, ['-D', dataDir, '-m', 'immediate', '-w', 'stop']).catch(() => {})
      }
      await rm(dataDir, { recursive: true, force: true })
    }
  } else {
    const containerName = `${tempPrefix}${randomUUID().slice(0, 12)}`
    dataDir = '/var/lib/postgresql/data'
    await execFileAsync('docker', [
      'run',
      '--rm',
      '-d',
      '--name',
      containerName,
      '-p',
      `127.0.0.1:${port}:5432`,
      '-e',
      'POSTGRES_USER=postgres',
      '-e',
      `POSTGRES_PASSWORD=${password}`,
      '-e',
      'POSTGRES_DB=postgres',
      'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325',
    ])
    stopBackend = async () => {
      await execFileAsync('docker', ['rm', '-f', containerName]).catch(() => {})
    }
  }

  const databaseUrl = `postgres://postgres:${password}@127.0.0.1:${port}/${databaseName}?sslmode=disable`
  let sql: postgres.Sql | undefined
  try {
    sql = postgres({
      host: '127.0.0.1',
      port,
      username: 'postgres',
      password,
      database: 'postgres',
      max: 4,
      idle_timeout: 5,
      connect_timeout: 5,
      onnotice: () => {},
    })

    let info: { version: number; path: string } | undefined
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const rows = await sql.unsafe(
          "select current_setting('server_version_num')::int as version, current_setting('data_directory') as path",
        )
        info = rows[0] as unknown as { version: number; path: string } | undefined
        if (info) break
      } catch {
        await delay(250)
      }
    }
    if (!info || Number(info.version) < 170000) {
      throw new Error('Disposable PostgreSQL 17+ failed to become ready')
    }
    if (localBin && !String(info.path).includes(tempPrefix)) {
      throw new Error('Unexpected local PostgreSQL data directory')
    }

    const activeSql = sql
    const applySchemas = async (targetSql: postgres.Sql = activeSql) => {
      const catalogSqlPath = fileURLToPath(new URL('../src/catalog-schema.sql', import.meta.url))
      await targetSql.file(catalogSqlPath)
      const marketplaceSqlPath = fileURLToPath(
        new URL('../src/marketplace-schema.sql', import.meta.url),
      )
      if (existsSync(marketplaceSqlPath)) {
        await targetSql.file(marketplaceSqlPath)
      }
      for (const mig of [
        '002_dual_network_identity.sql',
        '003_checkout_intents.sql',
        '004_pq_keys_and_assets.sql',
        '005_intent_lock.sql',
        '006_testnet_assets.sql',
        '007_smart_accounts_and_agents.sql',
        '008_agent_procurement_details.sql',
        '009_confidential_and_zk.sql',
        '010_negotiation_keys.sql',
        '011_zk_order_proofs.sql',
        '012_catalog_pq_proof.sql',
        '013_manual_review_items.sql',
        '014_review_upload_sessions.sql',
        '015_api_latency_indexes.sql',
      ]) {
        const migPath = fileURLToPath(new URL('../src/migrations/' + mig, import.meta.url))
        if (existsSync(migPath)) {
          await targetSql.file(migPath)
        }
      }
    }

    const createIsolatedSchema = async () => {
      const schema = 'test_' + randomUUID().replaceAll('-', '')
      await activeSql.unsafe(`CREATE SCHEMA ${schema}`)
      const scoped = postgres({
        host: '127.0.0.1',
        port,
        username: 'postgres',
        password,
        database: 'postgres',
        max: 2,
        idle_timeout: 5,
        onnotice: () => {},
        connection: { search_path: schema },
      })
      return {
        sql: scoped,
        schema,
        async cleanup() {
          await scoped.end({ timeout: 2 })
          await activeSql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
        },
      }
    }

    return {
      sql: activeSql,
      port,
      password,
      dataDir,
      databaseUrl,
      createIsolatedSchema,
      applySchemas,
      async stop() {
        await activeSql.end({ timeout: 2 }).catch(() => {})
        await stopBackend()
      },
    }
  } catch (error) {
    await sql?.end({ timeout: 2 }).catch(() => {})
    await stopBackend()
    throw error
  }
}

export async function startDisposablePostgres(dockerOnly = false): Promise<DisposablePostgres> {
  return startDisposablePostgresInternal({ dockerOnly })
}

const PG_IDENT_PATTERN = /^[a-z][a-z0-9_]*$/

function assertSafeIdent(ident: string): string {
  if (!PG_IDENT_PATTERN.test(ident)) {
    throw new Error(`Unsafe PostgreSQL identifier: ${ident}`)
  }
  return ident
}

async function provisionIsolatedCluster(
  target: MigrationTarget,
  databaseName: 'testnet_db' | 'mainnet_db',
  dockerOnly = false,
): Promise<DisposableCluster> {
  const migratorRole = assertSafeIdent(`${target}_migrator`)
  const runtimeRole = assertSafeIdent(`${target}_app`)
  const dbName = assertSafeIdent(databaseName)
  const migratorPassword = randomBytes(16).toString('hex')
  const runtimePassword = randomBytes(16).toString('hex')

  const base = await startDisposablePostgresInternal({
    dockerOnly,
    tempPrefix: `stemproof-pg-${target}-`,
    databaseName: dbName,
  })

  let dbAdminSql: postgres.Sql | undefined
  let migratorSql: postgres.Sql | undefined
  let runtimeSql: postgres.Sql | undefined
  try {
    await base.sql.unsafe(
      `CREATE ROLE ${migratorRole} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${migratorPassword}'`,
    )
    await base.sql.unsafe(
      `CREATE ROLE ${runtimeRole} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD '${runtimePassword}'`,
    )
    await base.sql.unsafe(`CREATE DATABASE ${dbName} OWNER ${migratorRole}`)
    await base.sql.unsafe(`REVOKE ALL ON DATABASE ${dbName} FROM PUBLIC`)
    await base.sql.unsafe(`GRANT CONNECT ON DATABASE ${dbName} TO ${migratorRole}`)
    await base.sql.unsafe(`GRANT CONNECT ON DATABASE ${dbName} TO ${runtimeRole}`)

    dbAdminSql = postgres({
      host: '127.0.0.1',
      port: base.port,
      username: 'postgres',
      password: base.password,
      database: dbName,
      max: 2,
      idle_timeout: 5,
      onnotice: () => {},
    })
    await dbAdminSql.unsafe(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`)
    await dbAdminSql.unsafe(`REVOKE ALL ON SCHEMA public FROM PUBLIC`)
    await dbAdminSql.unsafe(`ALTER SCHEMA public OWNER TO ${migratorRole}`)
    await dbAdminSql.unsafe(`GRANT ALL ON SCHEMA public TO ${migratorRole}`)
    await dbAdminSql.unsafe(`GRANT USAGE ON SCHEMA public TO ${runtimeRole}`)
    await dbAdminSql.end({ timeout: 2 })
    dbAdminSql = undefined

    const migratorUrl = `postgres://${migratorRole}:${migratorPassword}@127.0.0.1:${base.port}/${dbName}?sslmode=disable`
    const runtimeUrl = `postgres://${runtimeRole}:${runtimePassword}@127.0.0.1:${base.port}/${dbName}?sslmode=disable`

    migratorSql = postgres({
      host: '127.0.0.1',
      port: base.port,
      username: migratorRole,
      password: migratorPassword,
      database: dbName,
      max: 4,
      idle_timeout: 5,
      connect_timeout: 5,
      onnotice: () => {},
    })
    await migratorSql.unsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${migratorRole} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${runtimeRole}`,
    )
    await migratorSql.unsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${migratorRole} IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${runtimeRole}`,
    )
    await migratorSql.unsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${migratorRole} IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${runtimeRole}`,
    )

    runtimeSql = postgres({
      host: '127.0.0.1',
      port: base.port,
      username: runtimeRole,
      password: runtimePassword,
      database: dbName,
      max: 4,
      idle_timeout: 5,
      connect_timeout: 5,
      onnotice: () => {},
    })

    const activeMigratorSql = migratorSql
    const activeRuntimeSql = runtimeSql
    const applyBaseAndMigrations = async (migrationsDir?: string) =>
      runAdditiveMigrations(activeMigratorSql, {
        target,
        baseSchemaPaths: defaultBaseSchemaPaths(),
        migrationsDir,
      })

    return {
      ...base,
      target,
      databaseName,
      migratorRole,
      runtimeRole,
      migratorUrl,
      runtimeUrl,
      migratorSql: activeMigratorSql,
      runtimeSql: activeRuntimeSql,
      applySchemas: (targetSql = activeMigratorSql) => base.applySchemas(targetSql),
      applyBaseAndMigrations,
      async stop() {
        await activeRuntimeSql.end({ timeout: 2 }).catch(() => {})
        await activeMigratorSql.end({ timeout: 2 }).catch(() => {})
        await base.stop()
      },
    }
  } catch (error) {
    await dbAdminSql?.end({ timeout: 2 }).catch(() => {})
    await runtimeSql?.end({ timeout: 2 }).catch(() => {})
    await migratorSql?.end({ timeout: 2 }).catch(() => {})
    await base.stop()
    throw error
  }
}

/**
 * Bootstraps two isolated disposable PostgreSQL 17 clusters (`testnet_db` and
 * `mainnet_db`), each with its own data directory/port, migration principal,
 * and least-privilege DML-only runtime principal.
 */
export async function startDualDisposablePostgres(
  dockerOnly = false,
): Promise<DualDisposablePostgres> {
  const settled = await Promise.allSettled([
    provisionIsolatedCluster('testnet', 'testnet_db', dockerOnly),
    provisionIsolatedCluster('mainnet', 'mainnet_db', dockerOnly),
  ])
  const [testnetResult, mainnetResult] = settled
  if (testnetResult.status === 'rejected' || mainnetResult.status === 'rejected') {
    if (testnetResult.status === 'fulfilled') await testnetResult.value.stop()
    if (mainnetResult.status === 'fulfilled') await mainnetResult.value.stop()
    const reason =
      testnetResult.status === 'rejected'
        ? testnetResult.reason
        : (mainnetResult as PromiseRejectedResult).reason
    throw reason
  }
  const testnet = testnetResult.value
  const mainnet = mainnetResult.value
  if (testnet.port === mainnet.port) {
    await Promise.all([testnet.stop(), mainnet.stop()])
    throw new Error('Disposable dual clusters failed isolation check: ports match')
  }
  return {
    testnet,
    mainnet,
    async stop() {
      await Promise.all([testnet.stop(), mainnet.stop()])
    },
  }
}

export async function createTempStorage(): Promise<Storage & { dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'stemproof-r2-'))
  function safePath(key: string): string {
    const clean = key.replace(/^\/+/, '')
    const full = resolve(dir, clean)
    if (!full.startsWith(resolve(dir) + (process.platform === 'win32' ? '\\' : '/')) && full !== resolve(dir)) {
      throw new Error('Invalid storage key')
    }
    return full
  }
  return {
    dir,
    async get(key) {
      return new Uint8Array(await readFile(safePath(key)))
    },
    async put(key, bytes) {
      const target = safePath(key)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes, { flag: 'wx' })
    },
    async remove(key) {
      await unlink(safePath(key))
    },
    async cleanup() {
      await rm(dir, { recursive: true, force: true })
    },
  }
}
