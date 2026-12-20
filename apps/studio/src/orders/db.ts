import { Dexie, type Table } from 'dexie'
import type { Journal } from '../catalog/payment'
import type { FavoriteRecord, StemCollection } from '../marketplace/favorites'
import type { Project, MixVersion, RecoverySnapshot } from '../workspace/store'

export class StudioDB extends Dexie {
  orders!: Table<Journal, string>
  projects!: Table<Project, string>
  mixVersions!: Table<MixVersion, string>
  recoverySnapshots!: Table<RecoverySnapshot, string>
  favorites!: Table<FavoriteRecord, string>
  collections!: Table<StemCollection, string>

  constructor(suffix = '') {
    super('stemproof-standing' + suffix)
    // The shipping v1 journal embeds proof bytes in each order.
    this.version(1).stores({ orders: 'txHash,account,created' })
    this.version(2).stores({
      projects: '&id, updatedAt, active',
      mixVersions: '&id, projectId, [projectId+createdAt]',
      favorites: '&stemId, addedAt',
      collections: '&id, updatedAt',
    })
    this.version(3).stores({
      projects: '&id, updatedAt, active',
      mixVersions: '&id, projectId, [projectId+createdAt]',
      recoverySnapshots: '&id, projectId, [projectId+createdAt]',
    }).upgrade(async (tx) => {
      await tx.table<Project, string>('projects').toCollection().modify((project) => {
        project.revision = typeof project.revision === 'number' ? project.revision : 1
      })
    })
  }
}

// Payment journals remain indexed by paying wallet, even outside a synced project.
export const db = new StudioDB()
export let workspaceDb = db
export function selectWorkspace(next: StudioDB) {
  workspaceDb = next
}
