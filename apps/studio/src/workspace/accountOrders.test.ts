import { beforeEach, expect, test, vi } from 'vitest'
import type { Cloud } from './cloudFiles'
import { fingerprint } from './accountCache'
import { purchases, recoverPurchases, savePurchases } from './accountOrders'

const controls = vi.hoisted(() => ({
  history: vi.fn(),
  backupMix: vi.fn(),
  restoreMix: vi.fn(),
}))

vi.mock('../catalog/mixRecovery', () => ({
  history: controls.history,
  backupMix: controls.backupMix,
  restoreMix: controls.restoreMix,
}))

beforeEach(() => {
  controls.history.mockReset()
  controls.backupMix.mockReset()
  controls.restoreMix.mockReset()
})

test('purchases maps history and savePurchases uploads only changed backups', async () => {
  const row = { txHash: 'tx-1', digest: 'digest-1', proof: new Uint8Array([1, 2, 3]) }
  controls.history.mockResolvedValue([row])
  controls.backupMix.mockResolvedValue(new Blob(['backup']))
  const rows = await purchases('owner')
  expect(rows).toHaveLength(1)
  expect(rows[0]!.name).toBe('mix/tx-1')
  expect(rows[0]!.signature).toEqual(['digest-1', 3])
  expect(await rows[0]!.backup('secret')).toBeInstanceOf(Blob)
  expect(controls.backupMix).toHaveBeenCalledWith(row, 'secret')

  const cloud = {
    upload: vi.fn(async (_name: string, bytes: Uint8Array) => ({ parts: ['p1'], bytes: bytes.length, secret: 's1' })),
    download: vi.fn(),
  } as unknown as Cloud
  const first = await savePurchases(cloud, 'secret', {}, rows)
  expect(cloud.upload).toHaveBeenCalledOnce()
  expect(first['mix/tx-1']).toMatchObject({ parts: ['p1'], bytes: 6 })
  expect(first['mix/tx-1']!.signature).toBe(await fingerprint(rows[0]!.signature))

  ;(cloud.upload as unknown as ReturnType<typeof vi.fn>).mockClear()
  const unchanged = await savePurchases(cloud, 'secret', first, rows)
  expect(cloud.upload).not.toHaveBeenCalled()
  expect(unchanged).toEqual(first)
})

test('recoverPurchases restores new or changed account backups and ignores other files', async () => {
  const row = { txHash: 'tx-1', digest: 'digest-1', proof: new Uint8Array([1]) }
  controls.history.mockResolvedValue([row])
  const matching = await fingerprint(['digest-1', 1])
  const cloud = {
    upload: vi.fn(),
    download: vi.fn(async () => new Uint8Array([9, 8])),
  } as unknown as Cloud
  await recoverPurchases(cloud, 'secret', 'owner', {
    'other/file': { parts: [], bytes: 1, secret: '', signature: 'x' },
    'mix/tx-1': { parts: ['p'], bytes: 2, secret: 's', signature: matching },
  })
  expect(cloud.download).not.toHaveBeenCalled()
  expect(controls.restoreMix).not.toHaveBeenCalled()

  await recoverPurchases(cloud, 'secret', 'owner', {
    'mix/tx-2': { parts: ['p'], bytes: 2, secret: 's', signature: 'changed' },
    'mix/tx-1': { parts: ['p'], bytes: 2, secret: 's', signature: 'different' },
  })
  expect(cloud.download).toHaveBeenCalledTimes(2)
  expect(controls.restoreMix).toHaveBeenCalledTimes(2)
  const [file, password, account] = controls.restoreMix.mock.calls[0]!
  expect(file).toBeInstanceOf(File)
  expect(password).toBe('secret')
  expect(account).toBe('owner')
})
