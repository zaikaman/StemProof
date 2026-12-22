import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { db as guest, StudioDB, selectWorkspace } from '../orders/db'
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

beforeEach(async () => {
  selectWorkspace(guest)
  await guest.favorites.clear()
  await guest.collections.clear()
})

afterEach(() => {
  selectWorkspace(guest)
})

describe('favorites and collections in IndexedDB', () => {
  test('toggles favorites and lists newest first', async () => {
    expect(await listFavorites()).toEqual([])
    expect(await isFavorite('stem-a')).toBe(false)
    expect(await toggleFavorite('stem-a')).toBe(true)
    expect(await isFavorite('stem-a')).toBe(true)
    expect(await toggleFavorite('stem-b')).toBe(true)
    await guest.favorites.update('stem-a', { addedAt: 1000 })
    await guest.favorites.update('stem-b', { addedAt: 2000 })
    expect(await listFavorites()).toEqual([
      { stemId: 'stem-b', addedAt: 2000 },
      { stemId: 'stem-a', addedAt: 1000 },
    ])
    expect(await toggleFavorite('stem-a')).toBe(false)
    expect(await listFavorites()).toEqual([{ stemId: 'stem-b', addedAt: 2000 }])
  })

  test('creates, lists, updates and deletes collections', async () => {
    await expect(createCollection('   ')).rejects.toThrow('Enter a collection name up to 60 characters.')
    await expect(createCollection('x'.repeat(61))).rejects.toThrow('Enter a collection name up to 60 characters.')
    const first = await createCollection('  Night   Drive ', ['a', 'b', 'a'])
    expect(first.name).toBe('Night Drive')
    expect(first.stemIds).toEqual(['a', 'b'])
    await expect(createCollection('night drive')).rejects.toThrow('A collection with this name already exists.')
    const second = await createCollection('Focus')
    await guest.collections.update(first.id, { updatedAt: 1000 })
    await guest.collections.update(second.id, { updatedAt: 2000 })
    expect(await listCollections()).toEqual([
      { ...second, updatedAt: 2000 },
      { ...first, updatedAt: 1000 },
    ])

    const added = await toggleStemInCollection(first.id, 'c')
    expect(added.stemIds).toEqual(['a', 'b', 'c'])
    expect((await addStemToCollection(first.id, 'c')).stemIds).toEqual(['a', 'b', 'c'])
    const removed = await toggleStemInCollection(first.id, 'b')
    expect(removed.stemIds).toEqual(['a', 'c'])
    expect((await removeStemFromCollection(first.id, 'z')).stemIds).toEqual(['a', 'c'])

    await deleteCollection(second.id)
    expect((await listCollections()).map(c => c.id)).toEqual([first.id])

    await expect(toggleStemInCollection('missing', 'a')).rejects.toThrow('Collection not found.')
    await expect(addStemToCollection('missing', 'a')).rejects.toThrow('Collection not found.')
    await expect(removeStemFromCollection('missing', 'a')).rejects.toThrow('Collection not found.')
  })

  test('throws on account store failures instead of using guest storage', async () => {
    const account = new StudioDB(':favorites-error')
    selectWorkspace(account)
    await account.delete()
    await expect(listFavorites()).rejects.toThrow('Could not access account favorites.')
    await expect(isFavorite('a')).rejects.toThrow('Could not access account favorites.')
    await expect(toggleFavorite('a')).rejects.toThrow('Could not access account favorites.')
    await expect(listCollections()).rejects.toThrow('Could not access account favorites.')
    await expect(createCollection('Mix')).rejects.toThrow('Could not access account favorites.')
    await expect(deleteCollection('id')).rejects.toThrow('Could not access account favorites.')
    await expect(addStemToCollection('id', 'a')).rejects.toThrow('Could not access account favorites.')
    await expect(removeStemFromCollection('id', 'a')).rejects.toThrow('Could not access account favorites.')
  })
})
