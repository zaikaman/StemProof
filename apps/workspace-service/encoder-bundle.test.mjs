import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import test from 'node:test'
import { checksum } from '../studio/src/supervisor/clap.ts'

test('packaged CLAP encoder matches pinned SHA-256 and retains Apache-2.0 notice', async () => {
  const encoderUrl = new URL('../../target/clap/' + checksum, import.meta.url)
  const licenseUrl = new URL('../../fixtures/receipts/upstream/LICENSE', import.meta.url)

  assert.ok(existsSync(encoderUrl), `Missing packaged CLAP encoder at ${encoderUrl.pathname}`)
  assert.ok(statSync(encoderUrl).isFile(), 'Packaged CLAP encoder must be a regular file')

  const hash = createHash('sha256')
  await pipeline(createReadStream(encoderUrl), async (source) => {
    for await (const chunk of source) hash.update(chunk)
  })
  assert.equal(hash.digest('hex'), checksum)

  assert.ok(existsSync(licenseUrl), 'Missing Apache-2.0 license notice for CLAP encoder')
  assert.ok(statSync(licenseUrl).isFile(), 'CLAP license notice must be a regular file')
})
