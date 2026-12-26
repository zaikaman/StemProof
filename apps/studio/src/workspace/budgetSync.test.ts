// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARRANGEMENT_V4_SA as profile } from '../../../../packages/stellar/src/deployment'
import * as smartAccountWallet from '../../../../packages/stellar/src/smartAccountWallet'
import type { AgentSessionRecord, SmartAccountRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { db } from '../orders/db'
import { available, syncBudget, walletAccounts, watchBudgets } from './budgetSync'

function makeAccount(overrides: Partial<SmartAccountRecord> = {}): SmartAccountRecord {
  return {
    contractId: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
    networkId: profile.networkId,
    ownerWallet: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
    campaignId: 'camp-1',
    credentialId: 'cred-1',
    rootPubkeyHex: '04' + 'ab'.repeat(64),
    asset: profile.nativeSac,
    assetSymbol: 'XLM',
    budgetCap: '150000000',
    spent: '20000000',
    maxPerOrder: '100000000',
    allowedContracts: [],
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    status: 'active',
    delegates: [
      {
        id: 'del-1',
        smartAccount: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
        delegatePubkey: '11'.repeat(32),
        role: 'supervisor_agent',
        maxPerOrder: '100000000',
        budgetCap: '120000000',
        spent: '20000000',
        requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        active: true,
        nonce: 1,
        revokedAt: null,
        createdAt: new Date().toISOString(),
      },
    ],
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('budgetSync', () => {
  beforeEach(async () => {
    await db.smartAccounts.clear()
    await db.agentSessions.clear()
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('computes available balance clamped at zero', () => {
    expect(available('100', '35')).toBe(65n)
    expect(available('100', '150')).toBe(0n)
  })

  it('syncs on-chain budgets and delegates without regressing newer spent values', async () => {
    const acct = makeAccount()
    await db.smartAccounts.put(acct)
    const session: AgentSessionRecord = {
      sessionId: 'del-1',
      networkId: profile.networkId,
      smartAccount: acct.contractId,
      delegateId: 'del-1',
      delegatePubkey: '11'.repeat(32),
      maxPerOrder: '100000000',
      remainingCap: '100000000',
      requiredRightsMask: 1,
      expiresAt: acct.expiresAt,
      active: true,
      createdAt: acct.createdAt,
    }
    await db.agentSessions.put(session)

    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValueOnce({
      cap: 150_000_000n,
      spent: 50_000_000n,
      maxPerOrder: 80_000_000n,
    })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockResolvedValueOnce({
      active: true,
      role: 'supervisor_agent',
      cap: 120_000_000n,
      spent: 40_000_000n,
      maxPerOrder: 80_000_000n,
      expiresAt: 1_900_000_000n,
      requiredRightsMask: 1,
      nonce: 2n,
      humanApprovalRequiredForPrivate: true,
    })
    await syncBudget(acct)

    const updated = await db.smartAccounts.get(acct.contractId)
    expect(updated?.spent).toBe('50000000')
    expect(updated?.delegates[0]?.spent).toBe('40000000')
    const updatedSession = await db.agentSessions.get('del-1')
    expect(updatedSession?.remainingCap).toBe('80000000')

    // Older RPC read must not overwrite newer confirmed spent value.
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValueOnce({
      cap: 150_000_000n,
      spent: 10_000_000n,
      maxPerOrder: 80_000_000n,
    })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockResolvedValueOnce(null)
    await syncBudget(acct)
    expect((await db.smartAccounts.get(acct.contractId))?.spent).toBe('50000000')

    // Missing budget throws cleanly.
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValueOnce(null)
    await expect(syncBudget(acct)).rejects.toThrow(/unavailable/)
  })

  it('filters wallet accounts and watches budget updates via liveQuery', async () => {
    const acct = makeAccount()
    await db.smartAccounts.put(acct)
    expect(await walletAccounts(acct.ownerWallet!)).toHaveLength(1)
    expect(await walletAccounts('GOTHER')).toHaveLength(0)

    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({
      cap: 150_000_000n,
      spent: 20_000_000n,
      maxPerOrder: 100_000_000n,
    })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockRejectedValue(new Error('rpc down'))
    const changed = vi.fn()
    const stop = watchBudgets(acct.ownerWallet!, changed)
    await new Promise((r) => setTimeout(r, 30))
    window.dispatchEvent(new Event('focus'))
    await new Promise((r) => setTimeout(r, 40))
    expect(changed).toHaveBeenCalled()
    stop()
    await new Promise((r) => setTimeout(r, 40))
  })
})
