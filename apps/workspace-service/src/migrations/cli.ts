import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3'
import postgres from 'postgres'
import { loadConfig, verifyDatabaseIdentity, type EnvironmentIdentity } from '../config.ts'
import { verifyBucketIdentity } from '../r2.ts'
import { defaultBaseSchemaPaths, runAdditiveMigrations } from './runner.ts'

async function tableExists(sql: postgres.Sql | postgres.TransactionSql, name: string): Promise<boolean> {
  const [row] = await sql<{ exists: string | null }[]>`
    select to_regclass(${name})::text as exists
  `
  return Boolean(row?.exists)
}

async function preCheckExistingIdentity(
  sql: postgres.Sql | postgres.TransactionSql,
  expected: EnvironmentIdentity,
): Promise<void> {
  if (!(await tableExists(sql, 'environment_identity'))) return
  const [row] = await sql<{ id: number }[]>`select id from environment_identity where id = 1`
  if (!row) return
  await verifyDatabaseIdentity(sql, expected, { initialize: false })
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const dryRun = args.has('--dry-run')
  for (const arg of args) {
    if (arg !== '--dry-run') {
      throw Error(`Unknown migration flag: ${arg}`)
    }
  }

  const config = loadConfig()
  const allowInit = config.initializeIdentity || config.network === 'testnet'
  const sql = postgres(config.database, {
    ssl: config.databaseTLS,
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
  })
  const r2 = new S3Client(config.storage)

  try {
    await r2.send(new HeadBucketCommand({ Bucket: config.bucket }))
    if (dryRun) {
      await preCheckExistingIdentity(sql, config.identity)
    } else {
      await verifyBucketIdentity(r2, config.bucket, config.identity, { initialize: allowInit })
    }

    const hasCatalog = await tableExists(sql, 'catalog_stems')
    const baseSchemaPaths = hasCatalog ? [] : defaultBaseSchemaPaths()

    const result = await runAdditiveMigrations(sql, {
      target: config.network,
      baseSchemaPaths,
      dryRun,
      preCheck: (tx) => preCheckExistingIdentity(tx, config.identity),
      log: (message) => console.log(message),
    })

    if (!dryRun) {
      await verifyDatabaseIdentity(sql, config.identity, { initialize: allowInit })
    }

    console.log(
      JSON.stringify({
        mode: dryRun ? 'dry-run' : 'applied',
        target: result.target,
        baseSchemasApplied: result.baseSchemasApplied,
        applied: result.applied,
        skipped: result.skipped,
        planned: result.planned,
      }),
    )
  } finally {
    r2.destroy()
    await sql.end({ timeout: 5 })
  }
}

main().catch((error) => {
  console.error('Migration failed:', error)
  process.exit(1)
})
