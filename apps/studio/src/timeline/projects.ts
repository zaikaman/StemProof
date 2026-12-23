import { verifyLicenseGrant, agreementDigest } from '@stemproof/generated/stemproof.js'
import { getLimits, importRecording, type Recording, type Session } from '../audio/arrange'

import type { Brief, BriefIds } from '../catalog/brief'

export type Licensing = {
  client: string
  campaign: string
  ids?: BriefIds
  useAt?: string | undefined
  brief?: Brief | undefined
}
export type Project = { id: string; name: string; session: Session; selected: number; licensing: Licensing }
export type Stored = Omit<Project, 'session'> & {
  sourceVersion?:string|undefined
  archivedAt?:number|null
  revision: number
  session: Omit<Session, 'sources'> & { sources: Omit<Recording, 'pcm'>[] }
  updated: number
  parent: string
}
let database: Promise<IDBDatabase> | undefined
let guest: Promise<IDBDatabase> | undefined
export function selectMixDatabase(next?: Promise<IDBDatabase>) {
  database = next
}
function localDatabase() {
  return (guest ??= openMixDatabase().catch(error => {
    guest = undefined
    throw error
  }))
}
function open() {
  return database ?? localDatabase()
}
export function openMixDatabase(suffix = '') {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('stemproof-multitrack' + suffix, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('mixes', { keyPath: 'id' })
      db.createObjectStore('audio')
      db.createObjectStore('current')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      reject(request.error)
    }
  })
}
export function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export const fresh = (): Project => ({
  id: crypto.randomUUID(),
  name: 'Untitled mix',
  licensing: { client: '', campaign: '' },
  selected: 0,
  session: { sources: [], tracks: [], clips: [] },
})
function metadata(p: Project) {
  const sources = p.session.sources.map(({ pcm: _pcm, ...rest }) => rest)
  return { ...p, parent: '', updated: Date.now(), session: { ...p.session, sources } }
}
export async function archiveMix(id:string,revision:number,archive:boolean){
 const db=await open()
 const tx=db.transaction(['mixes','current'],'readwrite')
 const done=committed(tx)
 const mixes=tx.objectStore('mixes'),current=tx.objectStore('current')
 const rows:Stored[]=await result(mixes.getAll())
 const row=rows.find(r=>r.id===id&&!r.parent)
 if(!row||row.revision!==revision||!!row.archivedAt===archive)throw Error('Mix changed. Refresh before trying again.')
 const active=await result(current.get('active'))
 mixes.put({...row,revision:revision+1,updated:Date.now(),archivedAt:archive?Date.now():null})
 if(archive&&active===id){
  const next=rows.filter(r=>!r.parent&&!r.archivedAt&&r.id!==id).sort((a,b)=>b.updated-a.updated)[0]
  if(next)current.put(next.id,'active')
  else current.delete('active')
 }else if(!archive&&!active)current.put(id,'active')
 await done
 if(typeof window!=='undefined')window.dispatchEvent(new Event('stemproof-mix-saved'))
}

export async function list(includeArchived=false): Promise<Stored[]> {
  const db = await open()
  const rows: Stored[] = await result(db.transaction('mixes').objectStore('mixes').getAll())
  const hidden=new Set(rows.filter(r=>r.archivedAt).map(r=>r.id))
  return rows.filter(r=>includeArchived||!hidden.has(r.parent||r.id)).sort((a, b) => b.updated - a.updated)
}
export async function read(id?: string, activate = false) {
  const db = await open()
  const key = id ?? (await result(db.transaction('current').objectStore('current').get('active')))
  if (!key) return
  const tx = db.transaction(['mixes', 'audio', 'current'], activate ? 'readwrite' : 'readonly')
  const row: Stored = await result(tx.objectStore('mixes').get(key))
  if (!row || row.archivedAt || (row.parent && (activate || !id))) throw Error('Project unavailable.')
  const store = tx.objectStore('audio')
  const audio = await Promise.all(row.session.sources.map((s) => result(store.get(s.id))))
  const sources = row.session.sources.map((s, i) => {
    const pcm = audio[i]
    if (!pcm) throw Error('Missing recording. Open a project backup.')
    return { ...s, pcm }
  })
  if (activate) {
    tx.objectStore('current').put(key, 'active')
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  }
  const project: Project = {
    id: row.id, name: row.name, selected: row.selected,
    licensing: row.licensing ?? { client: '', campaign: '' },
    session: { ...row.session, sources },
  }
  return { project, revision: row.revision ?? 0 }
}
export class ProjectConflict extends Error {
  constructor(readonly newer: Stored | null) {
    super('Another tab saved this mix. Resolve the conflict before switching projects.')
  }
}

async function persist(p: Project, expected: number, version: string, db: IDBDatabase, signal?: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction(['audio', 'mixes', 'current'], 'readwrite')
    signal?.throwIfAborted()
    const abort = () => tx.abort()
    signal?.addEventListener('abort', abort, { once:true })
    const release = () => signal?.removeEventListener('abort', abort)
    const revision = expected + 1
    tx.oncomplete = () => {
      release()
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('stemproof-mix-saved'))
      resolve(revision)
    }
    tx.onabort = () => { release(); reject(signal?.reason ?? tx.error) }
    const mixes = tx.objectStore('mixes')
    const check = mixes.get(p.id)
    check.onsuccess = () => {
      const current: Stored | undefined = check.result
      if (!current && expected !== 0) {
        reject(new ProjectConflict(null))
        tx.abort()
        return
      }
      if (current && (current.archivedAt || (current.revision ?? 0) !== expected)) {
        reject(new ProjectConflict(current))
        tx.abort()
        return
      }
      const audio = tx.objectStore('audio')
      for (const s of p.session.sources) {
        const request = audio.getKey(s.id)
        request.onsuccess = () => {
          if (!request.result) audio.add(s.pcm, s.id)
        }
      }
      const sourceVersion=version?crypto.randomUUID():current?.sourceVersion
      const row = { ...metadata(p), revision,sourceVersion }
      mixes.put(row)
      if (version) mixes.add({ ...row, name: version, parent: p.id, id:sourceVersion })
      tx.objectStore('current').put(p.id, 'active')
    }
  })
}

// One queue per open mix. Edits made during a commit inherit its revision only on success.
export function projectWriter(revision = 0) {
  const source = database
  let pending = Promise.resolve()
  const write = (project: Project, version = '', signal?: AbortSignal) => {
    const save = pending.then(async () => {
      revision = await persist(project, revision, version, await (source ?? localDatabase()), signal)
    })
    pending = save.catch(() => {})
    return save
  }
  return Object.assign(write, {
    remove: async (id: string) => {
      await pending
      await removeMix({ id, revision, parent: '' }, source ?? localDatabase())
    },
  })
}
// Keep purchases and shared audio independent of project deletion.
export async function removeMix(row: Pick<Stored, 'id' | 'revision' | 'parent'>, source = open()) {
  const db = await source
  const tx = db.transaction(['mixes', 'current'], 'readwrite')
  const mixes = tx.objectStore('mixes')
  const current = tx.objectStore('current')
  const done = committed(tx)
  const check = mixes.get(row.id)
  let removed = false
  check.onsuccess = () => {
    if (!check.result || check.result.revision !== row.revision || check.result.parent !== row.parent) return
    mixes.delete(row.id)
    removed = true
    if (row.parent) return
    const all = mixes.getAll()
    all.onsuccess = () => {
      for (const version of all.result as Stored[]) if (version.parent === row.id) mixes.delete(version.id)
    }
    const active = current.get('active')
    active.onsuccess = () => {
      if (active.result === row.id) current.delete('active')
    }
  }
  await done
  if (removed && typeof window !== 'undefined') window.dispatchEvent(new Event('stemproof-mix-saved'))
  if (!removed) throw Error('This item changed or was deleted. Reopen projects to refresh.')
}

export function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

// A cursor keeps memory bounded even when the library exceeds the per-mix limit.
export async function recordingStorage(clean = false) {
  const db = await open()
  const tx = db.transaction(['mixes', 'audio'], clean ? 'readwrite' : 'readonly')
  const done = committed(tx)
  let bytes = 0, unused = 0
  const mixes = tx.objectStore('mixes').getAll()
  mixes.onsuccess = () => {
    const used = new Set((mixes.result as Stored[]).flatMap(row => row.session.sources.map(s => s.id)))
    const audio = tx.objectStore('audio').openCursor()
    audio.onsuccess = () => {
      const cursor = audio.result
      if (!cursor) return
      const size = cursor.value.byteLength
      if (!used.has(String(cursor.key))) {
        if (clean) cursor.delete()
        else unused += size
      } else bytes += size
      cursor.continue()
    }
  }
  await done
  return { bytes: bytes + unused, unused }
}

export function exportProject(p: Project) {
  // Standalone project exports omit client details and reopen as new projects.
  const { licensing: _, ...mix } = metadata(p)
  const header = new TextEncoder().encode(JSON.stringify({ format: 'stemproof-mix/1', ...mix }))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, header.length)
  const file = new Blob([size, header, ...p.session.sources.map((s) => s.pcm.slice())])
  const a = document.createElement('a')
  a.download = (p.name.trim() || 'Untitled mix') + '.spmix'
  a.href = URL.createObjectURL(file)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export function original(s: Recording) {
  const header = new DataView(new ArrayBuffer(44))
  header.setUint32(0, 0x52494646)
  header.setUint32(4, 36 + s.pcm.length, true)
  header.setUint32(8, 0x57415645)
  header.setUint32(12, 0x666d7420)
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, s.channels, true)
  header.setUint32(24, 48000, true)
  header.setUint32(28, 96000 * s.channels, true)
  header.setUint16(32, 2 * s.channels, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461)
  header.setUint32(40, s.pcm.length, true)
  return new File([header, s.pcm.slice()], s.name, { type: 'audio/wav' })
}

export async function importProject(file: File): Promise<Project> {
  const lim = getLimits()
  const cap = 2 * 1024 * 1024
  const bad = Error('Invalid project. Choose a complete .spmix file.')
  if (file.size > lim.bytes + cap + 4) throw bad
  let offset = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0) + 4
  if (offset > cap + 4 || file.size - offset > lim.bytes) throw bad
  const row: Omit<Stored, 'licensing'> & { format: string } = JSON.parse(await file.slice(4, offset).text())
  const { sources, tracks, clips } = row.session
  const int = (v: number, max: number) => Number.isInteger(v) && v >= 0 && v <= max
  const label = (v: string) => typeof v === 'string' && v.length <= 512
  if (
    row.format !== 'stemproof-mix/1' ||
    !label(row.name) ||
    !Array.isArray(sources) ||
    !Array.isArray(tracks) ||
    !Array.isArray(clips) ||
    sources.length > lim.sources ||
    tracks.length > lim.tracks ||
    clips.length > lim.clips ||
    !int(row.selected, Math.max(0, clips.length - 1)) ||
    tracks.some(
      (t, i) =>
        (t.label !== undefined && !label(t.label)) ||
        !int(t.gain, lim.unity * 2) ||
        !int(Math.abs(t.pan), lim.pan) ||
        typeof t.pan !== 'number' ||
        typeof t.mute !== 'boolean' ||
        new Set(clips.filter((c) => c.track === i).map((c) => c.source)).size !== 1,
    ) ||
    clips.some(
      (c) =>
        (c.label !== undefined && !label(c.label)) ||
        !int(c.source, sources.length - 1) ||
        !int(c.track, tracks.length - 1) ||
        (c.fadeIn !== undefined && !int(c.fadeIn, lim.frames)) ||
        (c.fadeOut !== undefined && !int(c.fadeOut, lim.frames)) ||
        ((c.fadeIn || c.fadeOut) && (c.fadeIn ?? 0) + (c.fadeOut ?? 0) >= c.to - c.from) ||
        !int(c.start, lim.frames) ||
        !int(c.from, sources[c.source]!.frames) ||
        !int(c.to, sources[c.source]!.frames),
    )
  )
    throw bad
  const recordings: Recording[] = []
  for (const [i, s] of sources.entries()) {
    if (
      !label(s.name) ||
      ![1, 2].includes(s.channels) ||
      !int(s.frames, lim.frames) ||
      !clips.some((c) => c.source === i)
    )
      throw bad
    const end = offset + s.channels * s.frames * 2
    const pcm = new Uint8Array(await file.slice(offset, end).arrayBuffer())
    const rec = await importRecording(original({ ...s, pcm }))
    if (rec.id !== s.id || recordings.some((r) => r.id === rec.id)) throw bad
    if (s.listing) {
      const { grant, title, artistName, agreement, grantSignature, id } = s.listing
      if (
        (s.listing.genre !== undefined && !label(s.listing.genre)) ||
        (s.listing.musicalKey != null && !label(s.listing.musicalKey)) ||
        (s.listing.bpm != null && !int(s.listing.bpm, 240)) ||
        typeof grantSignature !== 'string' ||
        typeof id !== 'string' ||
        typeof title !== 'string' ||
        typeof artistName !== 'string' ||
        typeof agreement !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(id) ||
        !/^[0-9a-f]{128}$/.test(grantSignature) ||
        !verifyLicenseGrant(
          new TextEncoder().encode(JSON.stringify(grant)),
          Uint8Array.from(grantSignature.match(/../g)!, (v) => parseInt(v, 16)),
        ) ||
        Array.from(agreementDigest(agreement), (v) => v.toString(16).padStart(2, '0')).join('') !==
          grant.agreementDigest
      )
        throw bad
      if (s.listing.frames !== rec.frames || s.listing.channels !== rec.channels) throw bad
      rec.listing = s.listing
    }
    recordings.push(rec)
    offset = end
  }
  if (offset !== file.size) throw bad
  return { ...fresh(), name: row.name, selected: row.selected, session: { sources: recordings, tracks, clips } }
}
