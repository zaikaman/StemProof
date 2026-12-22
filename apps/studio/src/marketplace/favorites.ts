import { db as guest, workspaceDb as studioDb } from '../orders/db'

export interface FavoriteRecord {
  stemId: string
  addedAt: number
}

export interface StemCollection {
  id: string
  name: string
  stemIds: string[]
  createdAt: number
  updatedAt: number
}

const STORAGE_KEY = 'stemproof.marketplace.v1'

let fallback = typeof indexedDB === 'undefined'
const getDb = () => fallback && studioDb === guest ? null : studioDb

type FallbackState = {
  favorites: FavoriteRecord[]
  collections: StemCollection[]
}

function readFallback(): FallbackState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { favorites: [], collections: [] }
    const parsed = JSON.parse(raw) as Partial<FallbackState>
    return {
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      collections: Array.isArray(parsed.collections) ? parsed.collections : [],
    }
  } catch {
    return { favorites: [], collections: [] }
  }
}

function writeFallback(state: FallbackState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* Storage quota or private mode */
  }
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function listFavorites(): Promise<FavoriteRecord[]> {
  const db = getDb()
  if (db) {
    try {
      return await db.favorites.orderBy('addedAt').reverse().toArray()
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  return [...readFallback().favorites].sort((a, b) => b.addedAt - a.addedAt)
}

export async function isFavorite(stemId: string): Promise<boolean> {
  const db = getDb()
  if (db) {
    try {
      return Boolean(await db.favorites.get(stemId))
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  return readFallback().favorites.some((f) => f.stemId === stemId)
}

export async function toggleFavorite(stemId: string): Promise<boolean> {
  const db = getDb()
  if (db) {
    try {
      return await db.transaction('rw', db.favorites, async () => {
        const existing = await db.favorites.get(stemId)
        if (existing) {
          await db.favorites.delete(stemId)
          return false
        }
        await db.favorites.put({ stemId, addedAt: Date.now() })
        return true
      })
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  const state = readFallback()
  const idx = state.favorites.findIndex((f) => f.stemId === stemId)
  if (idx >= 0) {
    state.favorites.splice(idx, 1)
    writeFallback(state)
    return false
  }
  state.favorites.push({ stemId, addedAt: Date.now() })
  writeFallback(state)
  return true
}

export async function listCollections(): Promise<StemCollection[]> {
  const db = getDb()
  if (db) {
    try {
      return await db.collections.orderBy('updatedAt').reverse().toArray()
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  return [...readFallback().collections].sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function createCollection(name: string, initialStemIds: string[] = []): Promise<StemCollection> {
  const clean = name.trim().replace(/\s+/g, ' ')
  if (!clean || clean.length > 60) {
    throw new Error('Enter a collection name up to 60 characters.')
  }
  const existing = await listCollections()
  if (existing.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error('A collection with this name already exists.')
  }
  const now = Date.now()
  const next: StemCollection = {
    id: createId(),
    name: clean,
    stemIds: Array.from(new Set(initialStemIds)),
    createdAt: now,
    updatedAt: now,
  }
  const db = getDb()
  if (db) {
    try {
      await db.collections.put(next)
      return next
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  const state = readFallback()
  state.collections.push(next)
  writeFallback(state)
  return next
}

export async function deleteCollection(id: string): Promise<void> {
  const db = getDb()
  if (db) {
    try {
      await db.collections.delete(id)
      return
    } catch {
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  const state = readFallback()
  state.collections = state.collections.filter((c) => c.id !== id)
  writeFallback(state)
}

export async function addStemToCollection(collectionId: string, stemId: string): Promise<StemCollection> {
  const db = getDb()
  if (db) {
    let found = false
    try {
      const updated = await db.transaction('rw', db.collections, async () => {
        const current = await db.collections.get(collectionId)
        if (!current) return undefined
        found = true
        const stemIds = current.stemIds.includes(stemId) ? current.stemIds : [...current.stemIds, stemId]
        const next: StemCollection = { ...current, stemIds, updatedAt: Date.now() }
        await db.collections.put(next)
        return next
      })
      if (!found) throw new Error('Collection not found.')
      return updated!
    } catch (error) {
      if (error instanceof Error && error.message === 'Collection not found.') throw error
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  const state = readFallback()
  const current = state.collections.find((c) => c.id === collectionId)
  if (!current) throw new Error('Collection not found.')
  if (!current.stemIds.includes(stemId)) current.stemIds = [...current.stemIds, stemId]
  current.updatedAt = Date.now()
  writeFallback(state)
  return { ...current }
}

export async function removeStemFromCollection(collectionId: string, stemId: string): Promise<StemCollection> {
  const db = getDb()
  if (db) {
    let found = false
    try {
      const updated = await db.transaction('rw', db.collections, async () => {
        const current = await db.collections.get(collectionId)
        if (!current) return undefined
        found = true
        const next: StemCollection = {
          ...current,
          stemIds: current.stemIds.filter((id) => id !== stemId),
          updatedAt: Date.now(),
        }
        await db.collections.put(next)
        return next
      })
      if (!found) throw new Error('Collection not found.')
      return updated!
    } catch (error) {
      if (error instanceof Error && error.message === 'Collection not found.') throw error
      if (db !== guest) throw Error('Could not access account favorites.')
      fallback = true
    }
  }
  const state = readFallback()
  const current = state.collections.find((c) => c.id === collectionId)
  if (!current) throw new Error('Collection not found.')
  current.stemIds = current.stemIds.filter((id) => id !== stemId)
  current.updatedAt = Date.now()
  writeFallback(state)
  return { ...current }
}

export async function toggleStemInCollection(collectionId: string, stemId: string): Promise<StemCollection> {
  const collections = await listCollections()
  const target = collections.find((c) => c.id === collectionId)
  if (!target) throw new Error('Collection not found.')
  return target.stemIds.includes(stemId)
    ? removeStemFromCollection(collectionId, stemId)
    : addStemToCollection(collectionId, stemId)
}
