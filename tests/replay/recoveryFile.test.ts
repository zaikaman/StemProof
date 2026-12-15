import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { initSync, review } from '@stemproof/generated/stemproof.js'
import type { Attempt, Policy, SignedOrder } from '../../packages/stellar/src/types'
import { db } from '../../apps/studio/src/orders/db'
import { recordApplied } from '../../apps/studio/src/orders/journal'
import { resume } from '../../apps/studio/src/orders/lock'
import { storeSource, loadSource } from '../../apps/studio/src/media/sourceStore'
import { encodeSnapshots, exportRecovery, importRecovery } from '../../apps/studio/src/orders/recoveryFile'

const read = (name: string) => readFileSync('fixtures/' + name)
const policy: Policy = JSON.parse(read('trust/policy.json').toString())
const capture = JSON.parse(read('receipts/a/capture.json').toString())
const attempt: Attempt = {
  txHash: capture.hash, sequence: '26841118943477763', minTime: '0', maxTime: '1797271853',
  stage: 'confirmed', envelopeXdr: capture.envelopeXdr, ledger: capture.ledger,
  resultXdr: capture.resultXdr, resultMetaXdr: capture.resultMetaXdr, feeStroops: capture.fee,
}
const pending: Attempt = {
  ...attempt, stage: 'signed_unsent', ledger: null, resultXdr: null, resultMetaXdr: null, feeStroops: null,
}
const bytes = (data: unknown) => new TextEncoder().encode(JSON.stringify(data))
let order: SignedOrder
const snapshot = (...attempts: Attempt[]) => ({ schema: 'stemproof/recovery/1', ...order, attempts })

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const { manifest } = JSON.parse(review(read('masters/a.wav'), undefined, read('briefs/a.json'),
    bytes(policy), read('trust/validators.toml')))
  order = { profile: policy.epoch, purchase: manifest.purchase, privateTerms: manifest.privateTerms }
})
afterEach(async () => { await db.delete({ disableAutoOpen: false }) })

test('restores a real journal as untrusted, deduplicates and exports only portable fields', async () => {
  const file = bytes(snapshot(attempt))
  const record = await importRecovery(file, policy)
  await importRecovery(file, policy)
  expect(record.status).toBe('reconciling')
  expect(await db.attempts.count()).toBe(1)
  expect((await db.attempts.toArray())[0]?.imported).toBe(true)
  const parts = await exportRecovery(record.key, policy)
  expect(parts).toHaveLength(1)
  expect(JSON.parse(new TextDecoder().decode(parts[0]))).toEqual(snapshot(attempt))
  await expect(importRecovery(bytes(snapshot(pending)), policy)).rejects.toBeDefined()
  expect((await db.attempts.toArray())[0]?.stage).toBe('confirmed')
})

test('an imported signed but unsent envelope cannot authorize submission', async () => {
  const record = await importRecovery(bytes(snapshot(pending)), policy)
  expect(record.status).toBe('reconciling')
  expect((await db.attempts.toArray())[0]?.imported).toBe(true)
  await expect(resume(record.key)).rejects.toThrow()
  const digest = record.purchase.items[0]!.source
  await expect(loadSource(digest)).rejects.toThrow()
  const wav = (name: string) => new File([Uint8Array.from(read('audio/' + name + '.wav'))], name)
  await expect(storeSource(wav('bass'), digest)).rejects.toThrow()
  await storeSource(wav('drums'), digest)
  expect((await loadSource(digest)).digest).toBe(digest)
})

test('accepts a missing optional metadata record without promoting a claim to paid', async () => {
  const record = await importRecovery(bytes(snapshot({ ...attempt, resultMetaXdr: null })), policy)
  expect(record.status).toBe('reconciling')
  expect((await db.attempts.toArray())[0]?.resultMetaXdr).toBeNull()
})

test('a conflicting snapshot cannot downgrade a locally captured transaction', async () => {
  const record = await importRecovery(bytes(snapshot(pending)), policy)
  await recordApplied(record.key, attempt)
  await expect(importRecovery(bytes(snapshot(pending)), policy)).rejects.toThrow('Conflicting journal')
  // The RPC capture survives import, but promotion still needs a matching marker.
  expect((await db.orders.get(record.key))?.status).toBe('reconciling')
  expect((await db.attempts.toArray())[0]).toMatchObject({...attempt,rpcChecked:true})
})

test('rejects unsupported profiles, tampered commitments and invalid policy before writing', async () => {
  const file = snapshot(attempt)
  for (const mutation of [
    { schema: 'stemproof/recovery/2' }, { profile: 'public' }, { hidden: true },
    { privateTerms: [] }, { purchase: { ...order.purchase, secret: 'never export' } },
    { privateTerms: order.privateTerms.map(terms => ({ ...terms, agreement: terms.agreement + '!' })) },
    { purchase: { ...order.purchase, items: order.purchase.items.map(item => ({ ...item, signature: '00'.repeat(64) })) } },
  ]) await expect(importRecovery(bytes({ ...file, ...mutation }), policy)).rejects.toBeDefined()
  for (const change of [{ epoch: 'wrong' }, { deploymentWasmHash: '00'.repeat(32) }, { signers: [] }]) {
    await expect(importRecovery(bytes(file), { ...policy, ...change })).rejects.toBeDefined()
  }
  expect(await db.orders.count()).toBe(0)
})

test('rejects forged stages and mismatched signed transaction, result and metadata fields', async () => {
  const other = JSON.parse(read('receipts/b/capture.json').toString())
  for (const change of [
    { stage: 'failed' }, { stage: 'signed_unsent' }, { stage: 'success' }, { ledger: 0 }, { ledger: 2 ** 32 },
    { txHash: other.hash }, { txHash: attempt.txHash.toUpperCase() }, { envelopeXdr: other.envelopeXdr },
    { envelopeXdr: attempt.envelopeXdr + ' ' }, { envelopeXdr: attempt.envelopeXdr.slice(0, -8) + 'AAAAAAAA' },
    { sequence: '0' }, { sequence: '0' + attempt.sequence }, { sequence: '1' }, { minTime: '1' },
    { maxTime: '0' }, { maxTime: '1' }, { feeStroops: '01' }, { feeStroops: '1' },
    { resultMetaXdr: other.resultMetaXdr }, { resultXdr: null }, { resultXdr: 'AA==' }, { extra: 1 },
    { resultMetaXdr: 'A'.repeat(4 * Math.ceil(4 * 1024 * 1024 / 3)) },
  ]) await expect(importRecovery(bytes(snapshot({ ...attempt, ...change } as Attempt)), policy)).rejects.toBeDefined()
  expect(await db.attempts.count()).toBe(0)
})

test('rejects duplicate keys, excessive nesting, empty and over-limit files, and conflicting rows atomically', async () => {
  const file = JSON.stringify(snapshot(pending))
  for (const data of [
    new Uint8Array(16 * 1024 * 1024 + 1),
    new TextEncoder().encode('{"schema":"stemproof/recovery/1",' + file.slice(1)),
    new TextEncoder().encode('['.repeat(17) + file + ']'.repeat(17)),
    bytes(snapshot()), bytes(snapshot(pending, attempt)), bytes(snapshot(...Array(33).fill(pending))),
    bytes(snapshot(pending, { ...pending, txHash: '00'.repeat(32) })),
  ]) await expect(importRecovery(data, policy)).rejects.toBeDefined()
  expect(await db.orders.count()).toBe(0)
  expect(await db.attempts.count()).toBe(0)
})

test('packs already checked rows in order by both count and UTF-8 size without truncation', () => {
  // Exercise pagination independently of signing, using synthetic payload lengths only.
  const rows = Array.from({ length: 33 }, (_, i) => ({ ...pending, txHash: i.toString(16).padStart(64, '0') }))
  const unpack = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data)).attempts as Attempt[]
  const parts = encodeSnapshots(order, rows).map(unpack)
  expect(parts.map(part => part.length)).toEqual([32, 1])
  expect(parts.flat()).toEqual(rows)
  const large = rows.slice(0, 4).map(row => ({ ...row, envelopeXdr: 'A'.repeat(5 * 1024 * 1024) }))
  expect(encodeSnapshots(order, large).map(part => unpack(part).length)).toEqual([3, 1])
  expect(() => encodeSnapshots(order, [{ ...pending, envelopeXdr: 'A'.repeat(16 * 1024 * 1024) }])).toThrow()
  expect(() => encodeSnapshots(order, [])).toThrow()
})
