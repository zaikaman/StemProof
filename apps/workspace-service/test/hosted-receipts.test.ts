import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import postgres from 'postgres'
import { receiptStore } from '../src/hostedReceipts.ts'
import { LEASE_MS } from '../../receipt-service/src/store.ts'

test('hosted collector preserves a capture and fences an interrupted claimant', async (t) => {
  const [port, password] = process.argv.slice(2)
  assert.match(password!, /^[0-9a-f]{32}$/)
  const sql = postgres({
    host: '127.0.0.1',
    port: Number(port),
    username: 'postgres',
    password,
    database: 'postgres',
  })
  t.after(() => sql.end())
  const read = (name: string) =>
    readFile(new URL('../../../fixtures/receipts/a/' + name, import.meta.url), 'utf8')
  const { hash, fee, ledger, envelopeXdr, resultXdr, resultMetaXdr } = JSON.parse(await read('capture.json'))
  const proof = await read('proof.json')
  const store = await receiptStore(sql)
  const now = Date.now(),
    profile = 'historical-replay'
  await store.cleanup(now)
  const pending = await store.register(profile, hash, now)
  assert.equal(pending.state, 'pending_rpc')
  const first = await store.claim(now)
  assert.ok(first)
  const next = now + LEASE_MS + 1
  const current = await store.claim(next)
  assert.ok(current)
  const record = { txHash: hash, feeStroops: String(fee), ledger, envelopeXdr, resultXdr, resultMetaXdr }
  assert.equal(await store.captured(first, record, next), false)
  assert.equal(await store.captured(current, record, next), true)
  const resumed = await receiptStore(sql)
  const lease = await resumed.claim(next)
  assert.deepEqual(lease?.capture, record)
  assert.ok(await resumed.publish(lease!, proof, next))
  assert.equal((await resumed.register(profile, hash, next)).state, 'available')
  assert.equal(await resumed.bundle(profile, hash), proof)
})
