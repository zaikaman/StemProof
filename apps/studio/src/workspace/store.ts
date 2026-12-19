import { db } from '../orders/db'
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

// Only copy editable data. A new project never inherits a payment or a version identity.
export function draftOf({ clientName, campaignName, validFrom, validUntil, recutsAllowed, brief, stemIds, arrangement }: Draft): Draft {
  return { clientName, campaignName, validFrom, validUntil, recutsAllowed, brief: brief ?? null, stemIds, arrangement }
}
export function newProject(title: string, draft: Draft): Project {
  const now = Date.now()
  return { ...structuredClone(draftOf(draft)), title: title.trim(), id: crypto.randomUUID(), active: 1, createdAt: now, updatedAt: now }
}

export const currentProject = () => db.projects.where('active').equals(1).first()
export const projects = () => db.projects.orderBy('updatedAt').reverse().toArray()
export const versions = (id: string) => db.mixVersions.where('projectId').equals(id).reverse().sortBy('versionNumber')

export function activate(project: Project) {
  return db.transaction('rw', db.projects, async () => {
    await db.projects.where('active').equals(1).modify({ active: 0 })
    await db.projects.put({ ...project, active: 1, updatedAt: Date.now() })
  })
}
export function deleteProject(id: string) {
  return db.transaction('rw', db.projects, db.mixVersions, async () => {
    await db.mixVersions.where('projectId').equals(id).delete()
    await db.projects.delete(id)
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

export function autosaver() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { id: string; draft: Draft; done: (saved: boolean) => void } | undefined
  let writing = Promise.resolve()
  function flush() {
    clearTimeout(timer)
    if (pending) {
      const { id, draft, done } = pending
      pending = undefined
      writing = writing.catch(() => {}).then(async () => {
        const changed = await db.projects.update(id, { ...draftOf(draft), updatedAt: Date.now() })
        if (!changed) throw Error('Project no longer exists.')
      })
      void writing.then(() => done(true), () => done(false))
    }
    return writing
  }
  return {
    flush,
    schedule(id: string, draft: Draft, done: (saved: boolean) => void) {
      if (pending && pending.id !== id) void flush()
      pending = { id, draft, done }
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
