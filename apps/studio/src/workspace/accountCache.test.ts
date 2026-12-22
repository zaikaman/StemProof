// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, expect, test, vi } from 'vitest'
import { db } from '../orders/db'
import { committed, openMixDatabase, type Stored } from '../timeline/projects'
import type { Cloud } from './cloudFiles'
import {
  activate,
  audioIds,
  cache,
  fetchRecording,
  fingerprint,
  guestSnapshot,
  hydrate,
  offerGuest,
  recording,
  snapshot,
} from './accountCache'

const connections: Array<{ close(): void }> = []
const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const action of cleanup.splice(0)) await action()
  for (const connection of connections.splice(0)) connection.close()
})

function request<T>(value: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    value.onsuccess = () => resolve(value.result)
    value.onerror = () => reject(value.error)
  })
}

function storedMix(id: string, sourceId: string, overrides: Partial<Stored> = {}): Stored {
  return {
    id,
    name: id,
    selected: 0,
    licensing: { client: '', campaign: '' },
    session: {
      sources: [{ id: sourceId, name: sourceId + '.wav', frames: 8, channels: 1 }],
      tracks: [],
      clips: [],
    },
    parent: '',
    revision: 1,
    updated: 100,
    ...overrides,
  }
}

async function addMix(db: IDBDatabase, row: Stored, audio?: Uint8Array) {
  const tx = db.transaction(['mixes', 'audio', 'current'], 'readwrite')
  tx.objectStore('mixes').put(row)
  if (audio) tx.objectStore('audio').put(audio, row.session.sources[0]!.id)
  await committed(tx)
}

test('snapshots, hydrates and activates account caches without losing data', async () => {
  const scope = ':test-' + crypto.randomUUID()
  const target = await cache(scope)
  connections.push(target.multi, target.catalog)
  await target.catalog.favorites.clear()
  await target.catalog.collections.clear()

  const value = { b: 1, a: 2 }
  expect(await fingerprint(value)).toBe(await fingerprint(value))
  expect(await fingerprint(value)).not.toBe(await fingerprint({ a: 2, b: 1 }))
  await expect(recording(target, 'missing')).rejects.toThrow('A recording is missing')

  const source = await cache(':source-' + crypto.randomUUID())
  connections.push(source.multi, source.catalog)
  await source.catalog.favorites.put({ stemId: 'favorite-source', addedAt: 1 })
  await source.catalog.collections.put({ id: 'collection-source', name: 'Source set', stemIds: ['s1'], createdAt: 1, updatedAt: 1 })
  const newest = storedMix('newest', 'audio-newest')
  const archived = storedMix('archived', 'audio-archived', { archivedAt: 5, updated: 200 })
  const child = storedMix('child', 'audio-child', { parent: 'newest', updated: 300 })
  await addMix(source.multi, newest, new Uint8Array([1, 2]))
  await addMix(source.multi, archived, new Uint8Array([3, 4]))
  await addMix(source.multi, child, new Uint8Array([5, 6]))
  const reviewName = 'read-' + crypto.randomUUID()
  localStorage.setItem(source.scope + 'stemproof-review-' + reviewName, 'cached-review')
  localStorage.setItem('sp-catalog-view', 'list')

  const data = await snapshot(source)
  expect(data.favorites).toEqual([{ stemId: 'favorite-source', addedAt: 1 }])
  expect(data.collections).toHaveLength(1)
  expect(data.mixes.map((mix) => mix.id).sort()).toEqual(['archived', 'child', 'newest'])
  expect(data.reviews).toEqual([[reviewName, 'cached-review']])
  expect(data.prefs.catalog).toBe('list')
  expect([...audioIds(data)].sort()).toEqual(['audio-archived', 'audio-child', 'audio-newest'])

  await hydrate(target, data, async () => new Uint8Array([9, 9]))
  const restored = await snapshot(target)
  expect(restored.mixes).toHaveLength(3)
  expect(restored.favorites).toEqual(data.favorites)
  expect(restored.collections).toEqual(data.collections)
  expect(restored.reviews).toEqual(data.reviews)
  const tx = target.multi.transaction(['audio', 'current'])
  expect(await request(tx.objectStore('audio').get('audio-newest'))).toEqual(new Uint8Array([9, 9]))
  expect(await request(tx.objectStore('current').get('active'))).toBe('newest')
  expect(await recording(target, 'audio-child')).toEqual(new Uint8Array([9, 9]))

  const cloud = {
    download: vi.fn(async (_name: string, _file: unknown) => new Uint8Array([7])),
  } as unknown as Cloud
  await expect(fetchRecording(cloud, {}, 'missing')).rejects.toThrow('Missing account recording')
  const remote = { parts: ['p'], bytes: 1, secret: 's' }
  expect(await fetchRecording(cloud, { 'pcm/missing': remote }, 'missing')).toEqual(new Uint8Array([7]))
  expect(cloud.download).toHaveBeenCalledWith('pcm/missing', remote)

  localStorage.removeItem('sp-catalog-view')
  expect((await snapshot(target)).prefs.catalog).toBe('covers')
  activate(target, { theme: 'light', catalog: 'covers' })
  expect(localStorage.getItem('sp-catalog-view')).toBe('covers')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('full')
  })
  activate(undefined, { theme: 'dark', catalog: 'list' })
})

test('guest snapshot and offerGuest summarize, ask and import only new records', async () => {
  const target = await cache(':target-' + crypto.randomUUID())
  connections.push(target.multi, target.catalog)
  await target.catalog.favorites.clear()
  await target.catalog.collections.clear()
  for (const store of ['mixes', 'audio', 'current']) {
    const tx = target.multi.transaction(store, 'readwrite')
    tx.objectStore(store).clear()
    await committed(tx)
  }
  const guest = await openMixDatabase()
  connections.push(guest)
  const guestId = crypto.randomUUID()
  const sourceId = crypto.randomUUID()
  const parentRow = storedMix(guestId, sourceId, { updated: 500 })
  const childId = crypto.randomUUID()
  await addMix(guest, parentRow, new Uint8Array([4, 5]))
  await addMix(guest, storedMix(childId, sourceId, { parent: guestId }))
  const favoriteId = 'favorite-' + crypto.randomUUID()
  const collectionId = 'collection-' + crypto.randomUUID()
  await db.favorites.put({ stemId: favoriteId, addedAt: 1 })
  await db.collections.put({ id: collectionId, name: 'Guest set ' + collectionId, stemIds: [], createdAt: 1, updatedAt: 1 })
  cleanup.push(async () => {
    const tx = guest.transaction(['mixes', 'audio', 'current'], 'readwrite')
    tx.objectStore('mixes').delete(guestId)
    tx.objectStore('mixes').delete(childId)
    tx.objectStore('audio').delete(sourceId)
    await committed(tx)
    await db.favorites.delete(favoriteId)
    await db.collections.delete(collectionId)
    for (const key of Object.keys(localStorage)) {
      if (key.includes(guestId) || key.includes(childId)) localStorage.removeItem(key)
    }
  })
  activate(undefined, { theme: 'light', catalog: 'covers' })
  const source = await cache('')
  connections.push(source.catalog)
  // guestSnapshot replaces the guest catalog read with global favorites and collections.
  const guestData = await guestSnapshot(source)
  expect(guestData.favorites).toEqual([{ stemId: favoriteId, addedAt: 1 }])
  expect(guestData.collections.some((row) => row.id === collectionId)).toBe(true)

  const asks: string[] = []
  expect(await offerGuest(target, async (summary) => {
    asks.push(summary)
    return false
  })).toBe(true)
  expect(asks[0]).toContain('1 project')
  expect(asks[0]).toContain('1 recording')
  expect(asks[0]).toContain('1 favorite')
  expect(asks[0]).toContain('1 collection')
  expect((await snapshot(target)).mixes).toHaveLength(0)

  expect(await offerGuest(target, async () => true)).toBe(true)
  expect((await snapshot(target)).mixes).toHaveLength(2)
  expect(await offerGuest(target, async () => true)).toBe(false)
})
