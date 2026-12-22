import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  addStemToCollection,
  createCollection,
  deleteCollection,
  isFavorite,
  listCollections,
  listFavorites,
  removeStemFromCollection,
  toggleFavorite,
  toggleStemInCollection,
} from './favorites'

describe('favorites fallback without IndexedDB', () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }

  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', storage)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  test('reads, writes, updates and deletes in local storage', async () => {
    expect(await listFavorites()).toEqual([])
    expect(await isFavorite('a')).toBe(false)
    expect(await toggleFavorite('a')).toBe(true)
    expect(await isFavorite('a')).toBe(true)
    expect(await toggleFavorite('a')).toBe(false)
    expect(await toggleFavorite('a')).toBe(true)
    expect((await listFavorites()).map(f => f.stemId)).toEqual(['a'])

    const created = await createCollection('  Mix   One ', ['a', 'b', 'a'])
    expect(created.name).toBe('Mix One')
    expect(created.stemIds).toEqual(['a', 'b'])
    await expect(createCollection('mix one')).rejects.toThrow('A collection with this name already exists.')
    expect((await listCollections()).map(c => c.id)).toEqual([created.id])

    const added = await addStemToCollection(created.id, 'c')
    expect(added.stemIds).toEqual(['a', 'b', 'c'])
    expect((await addStemToCollection(created.id, 'c')).stemIds).toEqual(['a', 'b', 'c'])
    expect((await removeStemFromCollection(created.id, 'b')).stemIds).toEqual(['a', 'c'])
    expect((await toggleStemInCollection(created.id, 'a')).stemIds).toEqual(['c'])
    expect((await toggleStemInCollection(created.id, 'd')).stemIds).toEqual(['c', 'd'])
    await expect(toggleStemInCollection('missing', 'a')).rejects.toThrow('Collection not found.')
    await expect(addStemToCollection('missing', 'a')).rejects.toThrow('Collection not found.')
    await expect(removeStemFromCollection('missing', 'a')).rejects.toThrow('Collection not found.')

    const second = await createCollection('Second')
    expect((await listCollections()).map(c => c.id).sort()).toEqual([created.id, second.id].sort())
    await deleteCollection(created.id)
    expect((await listCollections()).map(c => c.id)).toEqual([second.id])
  })

  test('survives corrupt and failing storage', async () => {
    localStorage.setItem('stemproof.marketplace.v1', '{broken')
    const api = await import('./favorites')
    expect(await api.listFavorites()).toEqual([])
    expect(await api.isFavorite('a')).toBe(false)
    expect(await api.listCollections()).toEqual([])
    localStorage.setItem('stemproof.marketplace.v1', JSON.stringify({ favorites: 'no', collections: null }))
    expect(await api.listFavorites()).toEqual([])
    expect(await api.listCollections()).toEqual([])

    vi.spyOn(storage, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(await api.toggleFavorite('b')).toBe(true)
    expect(await api.listFavorites()).toEqual([])
  })
})
