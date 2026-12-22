// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '../orders/db'
import {
  activate,
  allProjects,
  autosaver,
  currentProject,
  deleteProject,
  draftOf,
  getProject,
  licenseStatus,
  newProject,
  notifyProjectChanged,
  projects,
  recoverySnapshots,
  renameProject,
  replaceProjectDraft,
  saveRecoverySnapshot,
  saveVersion,
  subscribeProjectChanges,
  versions,
  DraftConflictError,
  type Draft,
} from './store'

const draft = (overrides: Partial<Draft> = {}): Draft => ({
  clientName: 'Northstar',
  campaignName: 'Spring',
  validFrom: '100',
  validUntil: '200',
  recutsAllowed: true,
  brief: null,
  stemIds: ['a', 'b', 'c'],
  arrangement: {
    masterFrames: 400,
    tracks: [0, 1, 2].map(() => ({ inFrame: 0, outFrame: 100, startFrame: 0, gainQ16: 65536, mute: false })),
  },
  ...overrides,
})

beforeEach(async () => {
  await db.projects.clear()
  await db.mixVersions.clear()
  await db.recoverySnapshots.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('project CRUD and versions', () => {
  test('creates projects with trimmed titles and cloned drafts', () => {
    const source = draft()
    const project = newProject('  Spring Mix  ', source)
    expect(project.title).toBe('Spring Mix')
    expect(newProject('   ', source).title).toBe('Untitled project')
    expect(project.active).toBe(1)
    expect(project.revision).toBe(1)
    expect(project.arrangement).not.toBe(source.arrangement)
    expect(draftOf(source).brief).toBeNull()
    expect(draftOf({ ...source, brief: { schema: 'stemproof/brief/1', campaignId: 'c', recipientId: 'r', label: 'l', useCode: 1, useAt: '100' } }).brief?.campaignId).toBe('c')
  })

  test('activates, renames, archives, lists and deletes projects', async () => {
    const first = newProject('First', draft())
    const second = newProject('Second', draft())
    const created = await activate(first)
    expect(created.active).toBe(1)
    expect((await getProject(first.id))?.title).toBe('First')
    expect((await currentProject())?.id).toBe(first.id)

    await activate(second)
    expect((await getProject(first.id))?.active).toBe(0)
    expect((await currentProject())?.id).toBe(second.id)
    expect((await activate({ ...first, title: 'Updated' })).title).toBe('First')

    await db.projects.update(first.id, { archivedAt: 10 })
    await expect(async () => { await activate({ ...first, archivedAt: 10 }) }).rejects.toThrow('Restore this project from Archived first.')
    expect((await projects()).map(p => p.id)).toEqual([second.id])
    expect((await allProjects()).map(p => p.id).sort()).toEqual([first.id, second.id].sort())

    const renamed = await renameProject(second.id, '  New Name ')
    expect(renamed.title).toBe('New Name')
    expect(renamed.revision).toBe(2)
    expect((await renameProject(second.id, '  ')).title).toBe('Untitled project')
    await expect(renameProject('missing', 'x')).rejects.toThrow('Project no longer exists.')

    const version = await saveVersion(second, '  Take 1 ', ' notes ')
    const versionsList = await versions(second.id)
    expect(versionsList).toHaveLength(1)
    expect(versionsList[0]).toMatchObject({ versionNumber: 1, label: 'Take 1', notes: 'notes', projectId: second.id })
    await saveVersion(second, 'Take 2')
    expect((await versions(second.id)).map(v => v.versionNumber).sort()).toEqual([1, 2])

    await saveRecoverySnapshot(second, 'Auto')
    const snapshots = await recoverySnapshots(second.id)
    expect(snapshots[0]).toMatchObject({ label: 'Auto', sourceVersionNumber: null, sourceVersionLabel: null })
    await saveRecoverySnapshot(second, 'Manual', { id: versionsList[0]!.id, versionNumber: 1, label: 'Take 1' })
    expect((await recoverySnapshots(second.id)).some(s => s.sourceVersionLabel === 'Take 1')).toBe(true)

    await db.projects.update(first.id, { archivedAt: null })
    await activate(first)
    await deleteProject(first.id)
    expect(await getProject(first.id)).toBeUndefined()
    expect(await currentProject()).toBeUndefined()
  })

  test('replaces drafts with revision checks and reports conflicts', async () => {
    const project = await activate(newProject('Mix', draft()))
    const replaced = await replaceProjectDraft(project.id, 1, draft({ campaignName: 'Winter' }))
    expect(replaced.campaignName).toBe('Winter')
    expect(replaced.revision).toBe(2)
    await expect(replaceProjectDraft(project.id, 1, draft())).rejects.toBeInstanceOf(DraftConflictError)
    await expect(replaceProjectDraft('missing', 1, draft())).rejects.toThrow('Project no longer exists.')
    await db.projects.update(project.id, { archivedAt: 1 })
    await expect(replaceProjectDraft(project.id, 2, draft())).rejects.toBeInstanceOf(DraftConflictError)
  })
})

describe('change notifications and autosave', () => {
  test('delivers storage and channel notifications and ignores invalid ones', async () => {
    const seen: Array<[string, number]> = []
    const off = subscribeProjectChanges((id, revision) => seen.push([id, revision]))
    try {
      notifyProjectChanged('p1', 3)
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'stemproof-workspace-project',
        newValue: JSON.stringify({ id: 'p2', revision: 4 }),
      }))
      window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'x' }))
      window.dispatchEvent(new StorageEvent('storage', { key: 'stemproof-workspace-project', newValue: null }))
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'stemproof-workspace-project',
        newValue: JSON.stringify({ id: 5, revision: 'bad' }),
      }))
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'stemproof-workspace-project',
        newValue: '{broken',
      }))
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(seen.some(([id]) => id === 'p2')).toBe(true)
      expect(window.localStorage.getItem('stemproof-workspace-project')).toContain('"id":"p1"')
    } finally {
      off()
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    notifyProjectChanged('p3', 5)
  })

  test('autosaves queued edits in order and reports conflicts', async () => {
    const project = await activate(newProject('Mix', draft()))
    const saver = autosaver()
    saver.track(project)
    expect(saver.revisionOf(project.id)).toBe(1)
    expect(saver.revisionOf('other')).toBeUndefined()

    let cancelled: boolean | undefined
    saver.schedule(project.id, 1, draft({ campaignName: 'One' }), ok => { cancelled = ok })
    saver.cancel(project.id)
    expect(cancelled).toBe(true)

    let discarded: boolean | undefined
    saver.schedule(project.id, 1, draft({ campaignName: 'Discard' }), ok => { discarded = ok })
    saver.discard(project.id)
    await saver.flush()
    expect(discarded).toBeUndefined()
    expect((await getProject(project.id))?.campaignName).toBe('Spring')

    let saved: boolean | undefined
    saver.schedule(project.id, 1, draft({ campaignName: 'Two' }), ok => { saved = ok })
    await saver.flush()
    expect(saved).toBe(true)
    expect((await getProject(project.id))?.campaignName).toBe('Two')
    expect(saver.revisionOf(project.id)).toBe(2)

    let secondSaved: boolean | undefined
    saver.schedule(project.id, 2, draft({ campaignName: 'Three' }), ok => { secondSaved = ok })
    await saver.flush()
    expect(secondSaved).toBe(true)
    expect((await getProject(project.id))?.campaignName).toBe('Three')

    const other = await activate(newProject('Other', draft()))
    let failed: boolean | undefined
    saver.schedule(other.id, 1, draft({ campaignName: 'Conflict' }), ok => { failed = ok })
    await db.projects.update(other.id, { revision: 5 })
    await expect(saver.flush()).rejects.toBeInstanceOf(DraftConflictError)
    expect(failed).toBe(false)

    await db.transaction('rw', db.projects, async () => {
      await db.projects.put({ ...project, campaignName: 'External', revision: 10 })
    })
    let conflict: boolean | undefined
    saver.schedule(project.id, 9, draft({ campaignName: 'Stale' }), ok => { conflict = ok })
    await expect(saver.flush()).rejects.toBeInstanceOf(DraftConflictError)
    expect(conflict).toBe(false)

    saver.discard('unknown')
    saver.cancel('unknown')
    let recovered: boolean | undefined
    saver.schedule(project.id, 10, draft({ campaignName: 'Recovered' }), ok => { recovered = ok })
    await saver.flush()
    expect(recovered).toBe(true)
    expect((await getProject(project.id))?.campaignName).toBe('Recovered')
    await expect(saver.flush()).resolves.toBeUndefined()
  })
})

describe('license status labels', () => {
  test('reports expired, upcoming, expiring and active windows', () => {
    const day = 86400
    const now = 1000 * day
    expect(licenseStatus(now - 10, now)).toEqual({ label: 'Expired', tone: 'fail' })
    expect(licenseStatus(now + 4 * day, now + 10 * day, now)).toEqual({ label: 'Starts in 4 days', tone: 'neutral' })
    expect(licenseStatus(now + day, now + 5 * day, now)).toEqual({ label: 'Starts in 1 day', tone: 'neutral' })
    expect(licenseStatus(now - day, now + 5 * day, now)).toEqual({ label: 'Expiring soon · 5 days left', tone: 'fail' })
    expect(licenseStatus(now - day, now + 20 * day, now)).toEqual({ label: 'Expiring soon · 20 days left', tone: 'warn' })
    expect(licenseStatus(now - day, now + 60 * day, now)).toEqual({ label: 'Active · 60 days left', tone: 'pass' })
    expect(licenseStatus(now - day, now + 2 * day, now)).toEqual({ label: 'Expiring soon · 2 days left', tone: 'fail' })
  })
})
