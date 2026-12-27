import { expect, test } from 'vitest'
import { logMetrics, queueMetrics } from '../../apps/receipt-service/src/logging'
import { createApi } from '../../apps/receipt-service/src/api'
import { Store } from '../../apps/receipt-service/src/store'
import { CATALOG, TESTNET } from '../../packages/stellar/src/deployment'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('operational samples use only registered epochs and finite integer fields', () => {
  const lines: string[] = []
  const log = (line: string) => lines.push(line)
  const dirty = { queueDepth: 4, headLagMs: NaN, secret: 'private', feeDeviations: Infinity, arbitrary: 32 }
  logMetrics('unregistered', dirty, log)
  logMetrics(CATALOG.epoch, dirty, log)
  expect(lines.map(line => JSON.parse(line))).toEqual([
    { network: CATALOG.network, epoch: CATALOG.epoch, queueDepth: 4 },
  ])
  expect(() => logMetrics(CATALOG.epoch, dirty, () => { throw Error() })).not.toThrow()
  expect(queueMetrics(2, 100, 86400101)).toEqual({ queueDepth: 2, pendingAgeMs: 86400001, retentionMarginMs: -1 })
  expect(queueMetrics(1, null, 5)).toEqual({ queueDepth: 1 })
})

test('receipt metrics isolate queues and redact denied and refused registrations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'receipt-metrics-'))
  const store = new Store(dir)
  try {
    const lines: string[] = []
    const api = createApi(store, TESTNET.epoch, [], { ready: () => false, log: line => lines.push(line) })
    const hash = 'ac'.repeat(32)
    store.register(TESTNET.epoch, hash, 1)
    store.register(CATALOG.epoch, hash, 2)
    expect(store.queue(TESTNET.epoch)).toEqual({ depth: 1, oldest: 1 })
    const path = '/v1/receipts/' + TESTNET.epoch + '/' + hash
    expect((await api.request(path, { method: 'PUT' })).status).toBe(503)
    expect((await api.request(path, { headers: { Origin: 'https://private.invalid' } })).status).toBe(403)
    expect(lines.join('')).not.toContain(hash)
    expect(lines.join('')).not.toContain('private')
    expect(lines.map(line => JSON.parse(line))).toEqual(expect.arrayContaining([
      expect.objectContaining({ epoch: TESTNET.epoch, registrationFailures: 1 }),
      expect.objectContaining({ epoch: TESTNET.epoch, accessDenials: 1 }),
    ]))
  } finally {
    store.close()
    rmSync(dir, { recursive: true })
  }
})
