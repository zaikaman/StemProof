import { Dexie, type Table } from 'dexie'
import type { Journal } from '../catalog/payment'
import type { FavoriteRecord, StemCollection } from '../marketplace/favorites'
import type { Project, MixVersion, RecoverySnapshot } from '../workspace/store'
import type { PqKeyRecord } from '../../../../packages/stellar/src/pqKeys'
import type { AgentSessionRecord, SmartAccountRecord } from '../../../../packages/stellar/src/smartAccountWallet'

export class StudioDB extends Dexie {
  orders!: Table<Journal, string>
  projects!: Table<Project, string>
  mixVersions!: Table<MixVersion, string>
  recoverySnapshots!: Table<RecoverySnapshot, string>
  favorites!: Table<FavoriteRecord, string>
  collections!: Table<StemCollection, string>
  pqKeys!: Table<PqKeyRecord, string>
  smartAccounts!: Table<SmartAccountRecord, string>
  pendingPayments!: Table<import('../supervisor/paymentRecovery').PendingPayment, string>
  agentMixes!: Table<import('../supervisor/agentMix').AgentMix, string>
  agentSessions!: Table<AgentSessionRecord, string>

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
    this.version(4).stores({
      pqKeys: '&keyId, owner, networkId, registeredOnChain, createdAt',
    })
    this.version(5).stores({
      smartAccounts: '&contractId, networkId, campaignId, status, expiresAt, createdAt',
      agentSessions: '&sessionId, networkId, smartAccount, delegateId, active, expiresAt',
    })
    this.version(6).stores({ agentMixes: '&id, wallet, smartAccount' })
    this.version(7).stores({ pendingPayments: '&smartAccount, wallet' })
  }
}

// Payment journals remain indexed by paying wallet, even outside a synced project.
export const db = new StudioDB()
export let workspaceDb = db
export function selectWorkspace(next: StudioDB) {
  workspaceDb = next
}
