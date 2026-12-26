import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type postgres from 'postgres'

export type MigrationTarget = 'testnet' | 'mainnet'

export interface MigrationFile {
  name: string
  path: string
  sha256: string
  sql: string
}

export interface MigrationRunOptions {
  target: MigrationTarget
  migrationsDir?: string
  baseSchemaPaths?: string[]
  /**
   * Optional guard invoked before applying base schemas and inside each
   * migration transaction (used to enforce environment_identity matching).
   */
  preCheck?: (sql: postgres.Sql | postgres.TransactionSql) => Promise<void>
  dryRun?: boolean
  log?: (message: string) => void
}

export interface MigrationRunResult {
  target: MigrationTarget
  baseSchemasApplied: string[]
  applied: string[]
  skipped: string[]
  planned: string[]
}

export const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/

const SEED_FILENAME_PATTERN = /(^|[_-])(seed|seeds|demo|fixture|fixtures)([_-]|\.|$)/i

const DESTRUCTIVE_SQL_PATTERN =
  /\b(TRUNCATE|DROP\s+TABLE|DROP\s+DATABASE|DROP\s+SCHEMA|DELETE\s+FROM)\b/i

export function defaultMigrationsDir(): string {
  return fileURLToPath(new URL('.', import.meta.url))
}

export function defaultBaseSchemaPaths(): string[] {
  const catalogPath = fileURLToPath(new URL('../catalog-schema.sql', import.meta.url))
  const marketplacePath = fileURLToPath(new URL('../marketplace-schema.sql', import.meta.url))
  return [catalogPath, marketplacePath].filter((p) => existsSync(p))
}

function normalizeSql(content: string): string {
  return content.replace(/\r\n/g, '\n')
}

export function sha256Hex(content: string): string {
  return createHash('sha256').update(normalizeSql(content), 'utf8').digest('hex')
}

/**
 * Strip SQL comments and blank single-quoted string literal contents so
 * additive-only checks do not trigger on explanatory comments or literals.
 */
function stripSqlComments(sql: string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]!
    const next = sql[i + 1]
    if (ch === "'") {
      out += "''"
      i += 1
      while (i < sql.length) {
        const c = sql[i]!
        i += 1
        if (c === "'") {
          if (sql[i] === "'") {
            i += 1
          } else {
            break
          }
        }
      }
      continue
    }
    if (ch === '-' && next === '-') {
      i += 2
      while (i < sql.length && sql[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1
      i += 2
      out += ' '
      continue
    }
    out += ch
    i += 1
  }
  return out
}

export function assertAdditiveMigrationSql(name: string, sqlText: string): void {
  const stripped = stripSqlComments(sqlText)
  const match = DESTRUCTIVE_SQL_PATTERN.exec(stripped)
  if (match) {
    throw new Error(
      `Non-additive SQL statement (${match[1]}) rejected in migration ${name}`,
    )
  }
}

export async function loadMigrations(
  migrationsDir: string = defaultMigrationsDir(),
): Promise<MigrationFile[]> {
  if (!existsSync(migrationsDir)) return []
  const entries = await readdir(migrationsDir, { withFileTypes: true })
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const migrations: MigrationFile[] = []
  for (const name of sqlFiles) {
    if (SEED_FILENAME_PATTERN.test(name)) {
      throw new Error(
        `Seed or fixture SQL file is not permitted in migrations directory: ${name}`,
      )
    }
    if (!MIGRATION_FILENAME_PATTERN.test(name)) {
      throw new Error(
        `Invalid migration filename ${name}; expected NNN_lowercase_name.sql`,
      )
    }
    const path = join(migrationsDir, name)
    const raw = await readFile(path, 'utf8')
    const sql = normalizeSql(raw)
    assertAdditiveMigrationSql(name, sql)
    migrations.push({
      name,
      path,
      sha256: sha256Hex(sql),
      sql,
    })
  }
  return migrations
}

async function hasMigrationsTable(sql: postgres.Sql): Promise<boolean> {
  const [row] = await sql<{ exists: string | null }[]>`
    select to_regclass('schema_migrations')::text as exists
  `
  return Boolean(row?.exists)
}

export async function ensureMigrationsTable(sql: postgres.Sql): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      sha256 text NOT NULL CHECK (length(sha256) = 64),
      target text NOT NULL CHECK (target IN ('testnet', 'mainnet')),
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)
}

interface AppliedMigrationRow {
  name: string
  sha256: string
  target: string
}

/**
 * Executes base schema DDL (if supplied) followed by strictly additive,
 * checksum-verified SQL migrations in deterministic filename order.
 *
 * Schema execution is intentionally separated from seed routines: this module
 * never imports or runs catalogSeeds.ts, demo audio, or fixture vectors.
 */
export async function runAdditiveMigrations(
  sql: postgres.Sql,
  options: MigrationRunOptions,
): Promise<MigrationRunResult> {
  const { target, baseSchemaPaths = [], dryRun = false, log } = options
  const migrations = await loadMigrations(options.migrationsDir)
  const result: MigrationRunResult = {
    target,
    baseSchemasApplied: [],
    applied: [],
    skipped: [],
    planned: [],
  }

  if (!dryRun && options.preCheck) {
    await options.preCheck(sql)
  }

  if (!dryRun) {
    for (const schemaPath of baseSchemaPaths) {
      await sql.file(schemaPath)
      const label = basename(schemaPath)
      result.baseSchemasApplied.push(label)
      log?.(`Applied base schema ${label} (${target})`)
    }
    await ensureMigrationsTable(sql)
  }

  const tableExists = dryRun ? await hasMigrationsTable(sql) : true
  const existingRows = tableExists
    ? await sql<AppliedMigrationRow[]>`
        select name, sha256, target from schema_migrations order by name asc
      `
    : []
  const appliedMap = new Map(existingRows.map((row) => [row.name, row]))

  for (const migration of migrations) {
    const existing = appliedMap.get(migration.name)
    if (existing) {
      if (existing.target !== target) {
        throw new Error(
          `Migration ${migration.name} was recorded for target ${existing.target}, refusing execution on ${target}`,
        )
      }
      if (existing.sha256 !== migration.sha256) {
        throw new Error(
          `Migration checksum drift detected for ${migration.name}: recorded ${existing.sha256}, current ${migration.sha256}`,
        )
      }
      result.skipped.push(migration.name)
      continue
    }

    if (dryRun) {
      result.planned.push(migration.name)
      log?.(`Planned additive migration ${migration.name} (${target})`)
      continue
    }

    await sql.begin(async (tx) => {
      if (options.preCheck) {
        await options.preCheck(tx)
      }
      await tx`select set_config('stemproof.migration_target', ${target}, true)`
      await tx.unsafe(migration.sql)
      await tx`
        insert into schema_migrations (name, sha256, target)
        values (${migration.name}, ${migration.sha256}, ${target})
      `
    })
    result.applied.push(migration.name)
    log?.(`Applied additive migration ${migration.name} (${target})`)
  }

  return result
}
