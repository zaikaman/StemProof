import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createKeyFile } from '../keys/crypto'
import { unhex } from '../keys/keyfile'
import { initSync, verifySignature, review, editionDigest } from '@stemproof/generated/stemproof.js'
import { signDigest } from './signEdition'
import { bytes, hex } from '../offers/wire'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
test('a disposable local editor signs raw native digest bytes only while the selection is current', async () => {
  const password = crypto.randomUUID()
  const key = await createKeyFile('editor', password, password)
  const file = new File([JSON.stringify(key)], 'editor.json')
  const { manifest } = JSON.parse(
    review(
      readFileSync('fixtures/masters/a.wav'),
      undefined,
      new Uint8Array(),
      new Uint8Array(),
      new Uint8Array(),
    ),
  )
  const other = manifest.edition.editor
  manifest.edition.editor = key.publicKey
  const digest = hex(editionDigest(bytes(manifest)))
  let checks = 0
  const signature = await signDigest(digest, key.publicKey, file, password, () => {
    checks++
  })
  expect(checks).toBe(2)
  expect(verifySignature(unhex(key.publicKey), unhex(digest), unhex(signature))).toBe(true)
  await expect(
    signDigest(digest, other, file, password, () => {
      checks++
    }),
  ).rejects.toThrow(/fingerprint/)
  await expect(
    signDigest(digest, key.publicKey, file, password, () => {
      throw Error('changed')
    }),
  ).rejects.toThrow('changed')
})
