import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { describe, expect, it } from 'vitest'
import { StudioDB, db, selectWorkspace, workspaceDb } from './db'
import type { Journal } from '../catalog/payment'
import type { PqKeyRecord } from '../../../../packages/stellar/src/pqKeys'
import type { AgentSessionRecord, SmartAccountRecord } from '../../../../packages/stellar/src/smartAccountWallet'

describe('StudioDB Dexie v4 -> v7 migration', () => {
  it('preserves existing v1/v2/v3 orders, projects, favorites, and v4 pqKeys while adding smartAccounts and agentSessions', async () => {
    const suffix = '-migration-test-' + Math.random().toString(36).slice(2)
    const dbName = 'stemproof-standing' + suffix

    // Seed a legacy v4 database before opening with StudioDB (v7).
    const legacy = new Dexie(dbName)
    legacy.version(1).stores({ orders: 'txHash,account,created' })
    legacy.version(2).stores({
      projects: '&id, updatedAt, active',
      mixVersions: '&id, projectId, [projectId+createdAt]',
      favorites: '&stemId, addedAt',
      collections: '&id, updatedAt',
    })
    legacy.version(3).stores({
      projects: '&id, updatedAt, active',
      mixVersions: '&id, projectId, [projectId+createdAt]',
      recoverySnapshots: '&id, projectId, [projectId+createdAt]',
    })
    legacy.version(4).stores({
      pqKeys: '&keyId, owner, networkId, registeredOnChain, createdAt',
    })
    await legacy.open()

    const sampleOrder = {
      txHash: 'a'.repeat(64),
      account: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      created: 1_700_000_000_000,
    } as unknown as Journal
    await legacy.table('orders').put(sampleOrder)

    await legacy.table('projects').put({
      id: 'proj-1',
      title: 'Legacy Mix',
      updatedAt: 1_700_000_000_000,
      active: 1,
      revision: 3,
    })

    const samplePqKey: PqKeyRecord = {
      keyId: 'b'.repeat(64),
      owner: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      networkId: 'c'.repeat(64),
      deploymentEpoch: 'testnet-p30-20261226-v4-pq',
      algorithm: 'ML-DSA-44',
      publicKey: new Uint8Array(1312).fill(7),
      wrappedPrivateKey: new Uint8Array(32).buffer,
      salt: new Uint8Array(16).fill(1),
      iv: new Uint8Array(12).fill(2),
      walletBindingSig: 'd'.repeat(128),
      popSig: '00'.repeat(2420),
      registeredOnChain: true,
      registerTxHash: 'e'.repeat(64),
      createdAt: '2026-12-26T00:00:00Z',
    }
    await legacy.table('pqKeys').put(samplePqKey)
    legacy.close()

    // Reopen using the v7 StudioDB schema.
    const upgraded = new StudioDB(suffix)
    await upgraded.open()

    expect(upgraded.verno).toBe(7)
    expect(await upgraded.agentMixes.count()).toBe(0)
    expect((await upgraded.orders.get('a'.repeat(64)))?.account).toBe(sampleOrder.account)
    expect((await upgraded.projects.get('proj-1'))?.title).toBe('Legacy Mix')
    expect((await upgraded.pqKeys.get('b'.repeat(64)))?.registeredOnChain).toBe(true)

    const smartAccount: SmartAccountRecord = {
      contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
      networkId: 'c'.repeat(64),
      campaignId: 'f'.repeat(64),
      campaignLabel: 'Launch Campaign',
      credentialId: 'Y3JlZC0x',
      rootPubkeyHex: '04' + '1'.repeat(128),
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      maxPerOrder: '100000000',
      spent: '0',
      allowedContracts: ['CBEBONK465QDO4GXKWB7YEKDW2P7BQFICVIRSUPDLFW4RFWNY7HB4XYP'],
      expiresAt: '2027-01-01T00:00:00Z',
      status: 'active',
      delegates: [],
      createdAt: '2026-12-26T00:00:00Z',
    }
    await upgraded.smartAccounts.put(smartAccount)

    const session: AgentSessionRecord = {
      sessionId: 'sess-1',
      networkId: 'c'.repeat(64),
      smartAccount: smartAccount.contractId,
      delegateId: 'del-1',
      delegatePubkey: '9'.repeat(64),
      maxPerOrder: '50000000',
      remainingCap: '150000000',
      requiredRightsMask: 1,
      expiresAt: '2027-01-01T00:00:00Z',
      active: true,
      createdAt: '2026-12-26T00:00:00Z',
    }
    await upgraded.agentSessions.put(session)

    expect((await upgraded.smartAccounts.get(smartAccount.contractId))?.campaignLabel).toBe('Launch Campaign')
    expect((await upgraded.agentSessions.get('sess-1'))?.maxPerOrder).toBe('50000000')
    upgraded.close()
    await Dexie.delete(dbName)
  })

  it('defaults missing project revision during v2 -> v7 upgrade and switches workspaceDb', async () => {
    const suffix = '-v2-upgrade-' + Math.random().toString(36).slice(2)
    const dbName = 'stemproof-standing' + suffix
    const legacy = new Dexie(dbName)
    legacy.version(1).stores({ orders: 'txHash,account,created' })
    legacy.version(2).stores({
      projects: '&id, updatedAt, active',
      mixVersions: '&id, projectId, [projectId+createdAt]',
      favorites: '&stemId, addedAt',
      collections: '&id, updatedAt',
    })
    await legacy.open()
    await legacy.table('projects').put({ id: 'p-old', title: 'Old', updatedAt: 1, active: 1 })
    legacy.close()

    const upgraded = new StudioDB(suffix)
    await upgraded.open()
    expect((await upgraded.projects.get('p-old'))?.revision).toBe(1)

    const previous = workspaceDb
    try {
      selectWorkspace(upgraded)
      expect(workspaceDb).toBe(upgraded)
    } finally {
      selectWorkspace(previous)
      expect(workspaceDb).toBe(db)
      upgraded.close()
      await Dexie.delete(dbName)
    }
  })
})
