import { getStoredTheme, getStoredSidebarCollapsed, restorePreferences } from '@stemproof/ui'
import { StudioDB, db, selectWorkspace } from '../orders/db'
import { committed, openMixDatabase, result, selectMixDatabase, type Stored } from '../timeline/projects'
import { reviewData, selectReviewCache } from './reviewCache'
import { enc, hex } from '../catalog/api'
import type { Cloud, RemoteFile } from './cloudFiles'
import { listFavorites, listCollections } from '../marketplace/favorites'

export async function fingerprint(value: unknown) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc(value))))
}

export async function cache(scope: string) {
  const catalog = scope ? new StudioDB(scope) : db
  const multi = await openMixDatabase(scope)
  return { scope, catalog, multi }
}
export type Cache = Awaited<ReturnType<typeof cache>>

export async function snapshot({ scope, catalog, multi }: Cache) {
  const [favorites, collections] = await catalog.transaction('r', [catalog.favorites, catalog.collections],
    () => Promise.all([catalog.favorites.toArray(), catalog.collections.toArray()]))
  const mixes: Stored[] = await result(multi.transaction('mixes').objectStore('mixes').getAll())
  const prefs = { theme: getStoredTheme(), catalog: localStorage.getItem('sp-catalog-view') === 'list' ? 'list' : 'covers' }
  return { favorites, collections, mixes, reviews: reviewData(scope), prefs }
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>
export async function guestSnapshot(source: Cache) {
  const data = await snapshot(source)
  data.favorites = await listFavorites()
  data.collections = await listCollections()
  return data
}

export function audioIds(data: Snapshot) {
  return new Set(data.mixes.flatMap(mix => mix.session.sources.map(source => source.id)))
}
export async function recording(source: Cache, id: string): Promise<Uint8Array> {
  const bytes = await result(source.multi.transaction('audio').objectStore('audio').get(id))
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('A recording is missing. Open a project backup.')
  return bytes
}

// Populate a fresh namespace before switching. A failed restore cannot modify the active projects.
export async function hydrate(target: Cache, data: Snapshot, read: (id: string) => Promise<Uint8Array>) {
  const { catalog, multi, scope } = target
  for (const id of audioIds(data)) {
    const pcm = await read(id)
    const tx = multi.transaction('audio', 'readwrite')
    tx.objectStore('audio').put(pcm, id)
    await committed(tx)
  }
  const tx = multi.transaction(['mixes', 'current'], 'readwrite')
  const latest = data.mixes.filter(m => !m.parent && !m.archivedAt).sort((a,b) => b.updated - a.updated)[0]
  if (latest) {
    const current = tx.objectStore('current')
    const active = current.get('active')
    active.onsuccess = () => { if (!active.result) current.put(latest.id, 'active') }
  }
  for (const row of data.mixes) tx.objectStore('mixes').add(row)
  await committed(tx)
  await catalog.transaction('rw', [catalog.favorites, catalog.collections],
    async () => {
      await catalog.favorites.bulkAdd(data.favorites)
      await catalog.collections.bulkAdd(data.collections)
    })
  for (const [name, value] of data.reviews) localStorage.setItem(scope + 'stemproof-review-' + name, value)
}

export function activate(target: Cache | undefined, prefs: Snapshot['prefs']) {
  selectWorkspace(target?.catalog ?? db)
  selectMixDatabase(target ? Promise.resolve(target.multi) : undefined)
  selectReviewCache(target?.scope ?? '')
  try { localStorage.setItem('sp-catalog-view', prefs.catalog) } catch { /* Keep the theme usable if storage fills. */ }
  restorePreferences(prefs.theme, getStoredSidebarCollapsed())
}

export async function fetchRecording(cloud: Cloud, files: Record<string, RemoteFile>, id: string) {
  const name = 'pcm/' + id
  if (!files[name]) throw Error('Missing account recording.')
  return cloud.download(name, files[name])
}

// Import only new records. Existing account edits always win over a browser copy.
export async function offerGuest(target: Cache, ask: (summary: string) => Promise<boolean>) {
  const source = await cache('')
  try {
    const guest = await guestSnapshot(source)
    const existing = await snapshot(target)
    const multi = guest.mixes.filter(m => !m.parent && !existing.mixes.some(other => other.id === m.id))
    const parents = new Set(multi.map(m => m.id))
    const favorites = guest.favorites.filter(f => !existing.favorites.some(other => other.stemId === f.stemId))
    const collections = guest.collections.filter(c => !existing.collections.some(other =>
      other.id === c.id || other.name.toLowerCase() === c.name.toLowerCase()))
    const additions = {
      mixes: guest.mixes.filter(m => parents.has(m.parent || m.id)),
      favorites, collections, reviews: [], prefs: existing.prefs,
    }
    if (!multi.length && !favorites.length && !collections.length) return false
    const summary = [
      [multi.length, 'project'], [audioIds(additions).size, 'recording'],
      [favorites.length, 'favorite'], [collections.length, 'collection'],
    ] as const
    const approved = await ask(summary.filter(([n]) => n > 0)
      .map(([n, label]) => n + ' ' + label + (n === 1 ? '' : 's')).join(', '))
    if (approved) await hydrate(target, additions, id => recording(source, id))
    return true
  } finally {
    source.multi.close()
  }
}
