import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { checksum, modelUrl } from '../apps/studio/src/supervisor/clap.ts'

export async function sha256File(filePath) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), async (source) => {
    for await (const chunk of source) hash.update(chunk)
  })
  return hash.digest('hex')
}

async function isVerifiedFile(filePath, expected) {
  const info = await stat(filePath).catch(() => null)
  if (!info?.isFile()) return false
  return (await sha256File(filePath)) === expected
}

async function downloadOnce(url, dest, expected) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) {
    const err = new Error(`CLAP encoder download failed with HTTP ${response.status}`)
    err.retryable = response.status === 429 || response.status >= 500
    throw err
  }
  if (url.startsWith('https://') && !response.url.startsWith('https://')) {
    const err = new Error(`Refusing non-HTTPS encoder redirect: ${response.url}`)
    err.retryable = false
    throw err
  }
  if (!response.body) {
    const err = new Error('CLAP encoder download returned an empty body')
    err.retryable = true
    throw err
  }

  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`
  const hash = createHash('sha256')
  const digest = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(response.body), digest, createWriteStream(tmp))
    const actual = hash.digest('hex')
    if (actual !== expected) {
      throw new Error(`CLAP encoder checksum mismatch: expected ${expected}, got ${actual}`)
    }
    await rename(tmp, dest)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

export async function fetchClapEncoder(
  destDir = resolve(import.meta.dirname, '../target/clap'),
  { url = modelUrl, expected = checksum, attempts = 3 } = {},
) {
  const dest = resolve(destDir, expected)
  if (await isVerifiedFile(dest, expected)) {
    return { path: dest, downloaded: false }
  }
  await mkdir(destDir, { recursive: true })
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await downloadOnce(url, dest, expected)
      return { path: dest, downloaded: true }
    } catch (error) {
      lastError = error
      const isChecksumError = error instanceof Error && error.message.includes('checksum mismatch')
      const isNonRetryableHttp = error && typeof error === 'object' && 'retryable' in error && error.retryable === false
      if (isChecksumError || isNonRetryableHttp || attempt === attempts) {
        throw error
      }
      await new Promise((r) => setTimeout(r, attempt * 2000))
    }
  }
  throw lastError
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const destDir = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '../target/clap')
  const result = await fetchClapEncoder(destDir)
  console.log(
    result.downloaded
      ? `Downloaded and verified CLAP encoder at ${result.path}`
      : `Verified CLAP encoder already present at ${result.path}`,
  )
}
