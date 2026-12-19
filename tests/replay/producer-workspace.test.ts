import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { db } from '../../apps/studio/src/orders/db'
import {
  activate, autosaver, currentProject, deleteProject, licenseStatus, newProject, saveVersion, versions,
  type Draft,
} from '../../apps/studio/src/workspace/store'

const draft: Draft = {
  stemIds: ['drums', 'bass', 'keys'], clientName: 'Northstar', campaignName: 'Spring',
  validFrom: '2026-01-01T00:00', validUntil: '2027-01-01T00:00', recutsAllowed: true, brief: null,
  arrangement: { masterFrames: 48000, tracks: [0, 1, 2].map(() => ({
    inFrame: 0, outFrame: 48000, startFrame: 0, gainQ16: 65536, mute: false,
  })) },
}

test('upgrade the actual standing journal without changing its keys or embedded proof', async () => {
  const row = { txHash: 'hash', account: 'payer', created: 1, proof: new Uint8Array([1, 2]) }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(db.name, 10)
    request.onupgradeneeded = () => {
      const orders = request.result.createObjectStore('orders', { keyPath: 'txHash' })
      for (const key of ['account', 'created']) orders.createIndex(key, key)
      orders.add(row)
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => { request.result.close(); resolve() }
  })
  expect(await db.orders.where('account').equals('payer').first()).toEqual(row)
  expect(db.verno).toBe(2)
  expect(db.tables.map(t => t.name)).toEqual(expect.arrayContaining(['projects', 'mixVersions', 'favorites', 'collections']))
})

test('coalesce edits for 350 ms, snapshot independently and isolate copies and deletes', async () => {
  const p = newProject('Spring', draft)
  await activate(p)
  const autosave = autosaver()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    autosave.schedule(p.id, { ...draft, campaignName: 'Early' }, () => {})
    autosave.schedule(p.id, { ...draft, campaignName: 'Late' }, () => {})
    await vi.advanceTimersByTimeAsync(349)
    expect((await currentProject())?.campaignName).toBe('Spring')
    await vi.advanceTimersByTimeAsync(1)
    await autosave.flush()
  } finally { vi.useRealTimers() }
  const saved = (await currentProject())!
  expect(saved.campaignName).toBe('Late')
  await saveVersion(saved, 'First')
  saved.arrangement.tracks[0]!.mute = true
  await saveVersion(saved, 'Muted')
  const history = await versions(p.id)
  expect(history.map(v => [v.versionNumber, v.arrangement.tracks[0]?.mute])).toEqual([[2, true], [1, false]])
  const copy = newProject('Copy', saved)
  await activate(copy)
  expect(copy.id).not.toBe(p.id)
  expect((await currentProject())?.arrangement).toEqual(saved.arrangement)
  expect(await versions(copy.id)).toEqual([])
  await deleteProject(p.id)
  expect(await versions(p.id)).toEqual([])
  expect((await currentProject())?.id).toBe(copy.id)
})

test('signed windows distinguish future, 30 and 7 day reminders and expiry', () => {
  const day = 86400
  const status = (days: number) => licenseStatus(0, (days + 1) * day, day)
  expect(licenseStatus(day, day * 2, 0).label).toContain('Starts')
  expect(status(31).label).toContain('Active')
  expect(status(30).label).toContain('Expiring soon')
  expect(status(7).tone).toBe('fail')
  expect(status(0).label).toBe('Expired')
})
