import { readFile, mkdir, writeFile } from 'node:fs/promises'
import postgres from 'postgres'
import { S3Client } from '@aws-sdk/client-s3'
import { encoder, verify } from '../studio/src/supervisor/encoder.ts'
import { checksum, modelUrl } from '../studio/src/supervisor/clap.ts'
import { loadConfig } from './src/config.ts'
import { r2Storage } from './src/r2.ts'
import { refreshVectors } from './src/vectors.ts'

const file = new URL('../../target/clap/' + checksum, import.meta.url)
if (import.meta.main && process.argv.includes('--download')) {
  const r = await fetch(modelUrl, { signal: AbortSignal.timeout(120000) })
  if (!r.ok) throw Error('Encoder download failed')
  const model = await verify(await r.arrayBuffer(), checksum)
  await mkdir(new URL('.', file), { recursive: true })
  await writeFile(file, new Uint8Array(model))
  console.log('Verified encoder ready.')
}
export async function loadEncoder() {
  return encoder(
    (await readFile(file)).buffer,
    (
      await readFile(
        new URL('../studio/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url),
      )
    ).buffer,
  )
}

if (import.meta.main && process.argv.includes('--backfill')) {
  const encode = await loadEncoder()
  const config = loadConfig()
  const sql = postgres(config.database, { ssl: config.databaseTLS, max: 2 })
  const client = new S3Client(config.storage)
  try {
    const result = await refreshVectors(sql, r2Storage(client, config.bucket), encode)
    console.log(result)
    if (result.failures) process.exitCode = 1
  } finally {
    client.destroy()
    await sql.end()
  }
}
