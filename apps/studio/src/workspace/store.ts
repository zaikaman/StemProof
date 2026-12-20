import { workspaceDb as db } from '../orders/db'
import type { Arrangement } from '../orders/project'
import type { Brief } from '../catalog/brief'

export type Draft = {
  clientName: string
  campaignName: string
  validFrom: string
  validUntil: string
  recutsAllowed: boolean
  brief: Brief | null
  stemIds: [string, string, string]
  arrangement: Arrangement
}
export type Project = Draft & {
  id: string
  title: string
  revision: number
  archivedAt?: number | null
  active: number
  createdAt: number
  updatedAt: number
}
export type MixVersion = Draft & {
  id: string
  projectId: string
  versionNumber: number
  label: string
  notes: string
  createdAt: number
}
export type RecoverySnapshot = Draft & {
  id: string
  projectId: string
  label: string
  sourceVersionNumber: number | null
  sourceVersionLabel: string | null
  createdAt: number
}

export class DraftConflictError extends Error {
  latest: Project
  constructor(latest: Project) {
    super('Another tab saved newer edits to this project.')
    this.name = 'DraftConflictError'
    this.latest = latest
  }
}

const CHANNEL = 'stemproof-workspace'
const SIGNAL_KEY = 'stemproof-workspace-project'
let channel: BroadcastChannel | undefined
function broadcaster() {
  if (typeof BroadcastChannel === 'undefined') return undefined
  return (channel ??= new BroadcastChannel(CHANNEL))
}
export function notifyProjectChanged(id: string, revision: number) {
  const message = JSON.stringify({ id, revision, at: Date.now() })
  broadcaster()?.postMessage(message)
  try {
    localStorage.setItem(SIGNAL_KEY, message)
  } catch {
    // Private storage modes can block localStorage; BroadcastChannel still works.
  }
}
export function subscribeProjectChanges(listener: (id: string, revision: number) => void) {
  const onChannel = (event: MessageEvent) => {
    try {
      const data = JSON.parse(String(event.data)) as { id?: unknown; revision?: unknown }
      if (typeof data.id === 'string' && typeof data.revision === 'number') listener(data.id, data.revision)
    } catch {
      // Ignore unrelated channel messages.
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SIGNAL_KEY || !event.newValue) return
    onChannel({ data: event.newValue } as MessageEvent)
  }
  const ch = broadcaster()
  ch?.addEventListener('message', onChannel)
  window.addEventListener('storage', onStorage)
  return () => {
    ch?.removeEventListener('message', onChannel)
    window.removeEventListener('storage', onStorage)
  }
}

// Only copy editable data. A new project never inherits a payment or a version identity.
export function draftOf({ clientName, campaignName, validFrom, validUntil, recutsAllowed, brief, stemIds, arrangement }: Draft): Draft {
  return { clientName, campaignName, validFrom, validUntil, recutsAllowed, brief: brief ?? null, stemIds, arrangement }
}
export function newProject(title: string, draft: Draft): Project {
  const now = Date.now()
  return {
    ...structuredClone(draftOf(draft)), title: title.trim() || 'Untitled project', id: crypto.randomUUID(),
    revision: 1, active: 1, createdAt: now, updatedAt: now,
  }
}

export const getProject = (id: string) => db.projects.get(id)
export const currentProject = () => db.projects.where('active').equals(1).first()
export const allProjects = () => db.projects.orderBy('updatedAt').reverse().toArray()
export const projects = async () => (await allProjects()).filter(p=>!p.archivedAt)
export async function archiveQuick(id:string,revision:number,archive:boolean){
 const database=db
 await database.transaction('rw',database.projects,async()=>{
  const row=await database.projects.get(id)
  if(!row||row.revision!==revision||!!row.archivedAt===archive)throw Error('Project changed. Refresh before trying again.')
  let active=row.active
  if(archive&&active){
   active=0
   const next=(await database.projects.orderBy('updatedAt').reverse().toArray()).find(p=>!p.archivedAt&&p.id!==id)
   if(next)await database.projects.update(next.id,{active:1})
  }else if(!archive&&!await database.projects.where('active').equals(1).count())active=1
  await database.projects.update(id,{active,revision:revision+1,updatedAt:Date.now(),archivedAt:archive?Date.now():null})
 })
 notifyProjectChanged(id,revision+1)
}
export const versions = (id: string) => db.mixVersions.where('projectId').equals(id).reverse().sortBy('versionNumber')
export const recoverySnapshots = (id: string) => db.recoverySnapshots.where('projectId').equals(id).reverse().sortBy('createdAt')

export function activate(project: Project) {
  return db.transaction('rw', db.projects, async () => {
    const existing = await db.projects.get(project.id)
    if(existing?.archivedAt)throw Error('Restore this project from Archived first.')
    await db.projects.where('active').equals(1).modify({ active: 0 })
    if (existing) {
      return (await db.projects.update(project.id, { active: 1, updatedAt: Date.now() })) ? (await db.projects.get(project.id))! : existing
    }
    const next = { ...project, active: 1, revision: project.revision || 1 }
    await db.projects.add(next)
    return next
  })
}
export function renameProject(projectId: string, title: string) {
  return db.transaction('rw', db.projects, async () => {
    const existing = await db.projects.get(projectId)
    if (!existing) throw Error('Project no longer exists.')
    const next = {
      ...existing, title: title.trim() || 'Untitled project',
      revision: (existing.revision || 1) + 1, updatedAt: Date.now(),
    }
    await db.projects.put(next)
    notifyProjectChanged(projectId, next.revision)
    return next
  })
}
export function deleteProject(id: string) {
  return db.transaction('rw', db.projects, db.mixVersions, db.recoverySnapshots, async () => {
    await db.mixVersions.where('projectId').equals(id).delete()
    await db.recoverySnapshots.where('projectId').equals(id).delete()
    await db.projects.delete(id)
    notifyProjectChanged(id, 0)
  })
}
export function saveVersion(project: Project, label: string, notes = '') {
  const snapshot = structuredClone(draftOf(project))
  return db.transaction('rw', db.mixVersions, async () => {
    const versionNumber = 1 + await db.mixVersions.where('projectId').equals(project.id).count()
    await db.mixVersions.add({
      ...snapshot, projectId: project.id, versionNumber, label: label.trim(), notes: notes.trim(),
      id: crypto.randomUUID(), createdAt: Date.now(),
    })
  })
}

export async function saveRecoverySnapshot(
  project: Project,
  label: string,
  sourceVersion?: Pick<MixVersion, 'id' | 'versionNumber' | 'label'>,
) {
  await db.recoverySnapshots.add({
    ...structuredClone(draftOf(project)),
    id: crypto.randomUUID(),
    projectId: project.id,
    label,
    sourceVersionNumber: sourceVersion?.versionNumber ?? null,
    sourceVersionLabel: sourceVersion?.label ?? null,
    createdAt: Date.now(),
  })
}

export function replaceProjectDraft(projectId: string, expectedRevision: number, draft: Draft) {
  return db.transaction('rw', db.projects, async () => {
    const existing = await db.projects.get(projectId)
    if (!existing) throw Error('Project no longer exists.')
    if (existing.archivedAt || (existing.revision || 1) !== expectedRevision) throw new DraftConflictError(existing)
    const next: Project = {
      ...existing, ...structuredClone(draftOf(draft)),
      revision: (existing.revision || 1) + 1, updatedAt: Date.now(),
    }
    await db.projects.put(next)
    notifyProjectChanged(projectId, next.revision)
    return next
  })
}

export function autosaver() {
  // A pending write belongs to the cache in which the editor opened.
  const owner = db
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { id: string; revision: number; draft: Draft; done: (saved: boolean) => void } | undefined
  let writing = Promise.resolve()
  let tracked: { id: string; revision: number } | undefined

  function flush() {
    clearTimeout(timer)
    if (pending) {
      const { id, revision, draft, done } = pending
      pending = undefined
      writing = writing.catch(() => {}).then(async () => {
        const db = owner
        const next = await db.transaction('rw', db.projects, async () => {
          const existing = await db.projects.get(id)
          if (!existing) throw Error('Project no longer exists.')
          // Use the latest revision this tab wrote so queued edits built from
          // an older UI snapshot still save in order within this tab.
          const expected = tracked?.id === id ? tracked.revision : revision
          if (existing.archivedAt || (existing.revision || 1) !== expected) throw new DraftConflictError(existing)
          const updated: Project = {
            ...existing, ...structuredClone(draftOf(draft)),
            revision: expected + 1, updatedAt: Date.now(),
          }
          await db.projects.put(updated)
          return updated
        })
        tracked = { id, revision: next.revision }
        notifyProjectChanged(id, next.revision)
      })
      void writing.then(() => done(true), () => done(false))
    }
    return writing
  }
  return {
    flush,
    cancel(id: string) {
      if (!pending || pending.id !== id) return
      const { done } = pending
      clearTimeout(timer)
      pending = undefined
      done(true)
    },
    discard(id: string) {
      if (!pending || pending.id !== id) return
      clearTimeout(timer)
      pending = undefined
    },
    track(project: Project) {
      tracked = { id: project.id, revision: project.revision || 1 }
    },
    revisionOf(id: string) {
      return tracked?.id === id ? tracked.revision : undefined
    },
    schedule(id: string, revision: number, draft: Draft, done: (saved: boolean) => void) {
      if (pending && (pending.id !== id || pending.revision !== revision)) void flush()
      tracked = { id, revision }
      pending = { id, revision, draft, done }
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), 350)
    },
  }
}

export function licenseStatus(from: number, until: number, now = Date.now() / 1000) {
  const remaining = (seconds: number) => {
    const days = Math.ceil(seconds / 86400)
    return days === 1 ? '1 day' : days + ' days'
  }
  const left = until - now
  if (left <= 0) return { label: 'Expired', tone: 'fail' } as const
  if (from > now) return { label: 'Starts in ' + remaining(from - now), tone: 'neutral' } as const
  if (left <= 30 * 86400) return {
    label: 'Expiring soon · ' + remaining(left) + ' left', tone: left <= 7 * 86400 ? 'fail' : 'warn',
  } as const
  return { label: 'Active · ' + remaining(left) + ' left', tone: 'pass' } as const
}
