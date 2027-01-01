// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayoutWallet } from '@stemproof/stellar'
import type {
  AgentSessionRecord,
  SmartAccountDelegateRecord,
  SmartAccountRecord,
} from '../../../../packages/stellar/src/smartAccountWallet'
import * as catalogApi from '../catalog/api'
import { db } from '../orders/db'
import {
  autoSyncAgentSession,
  ensureDelegateSynced,
  ensureSmartAccountSynced,
  reconcileSmartAccountWithBackend,
} from './smartAccountSync'

function makeWallet(account = 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN'): PayoutWallet {
  return {
    account,
    walletId: 'session',
    walletName: 'Test Wallet',
    sign: async (x) => x,
    disconnect: async () => {},
    signMessage: async () => 'aa'.repeat(64),
    signApproval: async () => 'aa'.repeat(64),
    funded: async () => true,
    balance: async () => '100000000',
  }
}

function makeDelegate(overrides: Partial<SmartAccountDelegateRecord> = {}): SmartAccountDelegateRecord {
  return {
    id: 'local-del-1',
    smartAccount: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
    delegatePubkey: '11'.repeat(32),
    role: 'supervisor_agent',
    maxPerOrder: '100000000',
    budgetCap: '200000000',
    spent: '0',
    requiredRightsMask: 1,
    humanApprovalRequiredForPrivate: true,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    active: true,
    nonce: 1,
    revokedAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function makeAccount(owner: string, delegates: SmartAccountDelegateRecord[] = [makeDelegate()]): SmartAccountRecord {
  return {
    contractId: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
    networkId: 'aa'.repeat(32),
    ownerWallet: owner,
    campaignId: 'campaign-abc',
    credentialId: 'cred-1',
    rootPubkeyHex: '04' + 'ab'.repeat(64),
    asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    assetSymbol: 'XLM',
    budgetCap: '500000000',
    maxPerOrder: '100000000',
    spent: '0',
    allowedContracts: [],
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    status: 'active',
    delegates,
    createdAt: new Date().toISOString(),
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('smartAccountSync', () => {
  beforeEach(async () => {
    await db.smartAccounts.clear()
    await db.agentSessions.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('rejects wallets without signApproval', async () => {
    const wallet: PayoutWallet = {
      account: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
      walletId: 'session',
      walletName: 'Read-only',
      sign: async (x) => x,
      signMessage: async () => '',
      signApproval: async () => '',
      funded: async () => false,
      balance: async () => '0',
      disconnect: async () => {},
    }
    delete (wallet as { signApproval?: unknown }).signApproval
    const acct = makeAccount(wallet.account)
    expect((await ensureSmartAccountSynced(wallet, acct)).ok).toBe(false)
    expect((await ensureDelegateSynced(wallet, acct, acct.delegates[0]!)).ok).toBe(false)
  })

  it('syncs accounts, accepts idempotent 200, and fails closed on 409 conflicts and errors', async () => {
    vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)
    const wallet = makeWallet()
    const acct = makeAccount(wallet.account)
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      return jsonResponse({ ok: true }, 201)
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await ensureSmartAccountSynced(wallet, acct)).toEqual({ ok: true, status: 201 })

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n2', challengeText: 'challenge' })
      return jsonResponse({ contractId: acct.contractId, delegates: [] }, 200)
    })
    expect(await ensureSmartAccountSynced(wallet, { ...acct, campaignId: 'ff'.repeat(32) })).toEqual({ ok: true, status: 200 })

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n3', challengeText: 'challenge' })
      return jsonResponse({ error: 'Smart account contract ID is already registered' }, 409)
    })
    expect(await ensureSmartAccountSynced(wallet, { ...acct, campaignId: 'ff'.repeat(32) })).toEqual({
      ok: false,
      status: 409,
      error: 'Smart account contract ID is already registered',
    })

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n4', challengeText: 'challenge' })
      return jsonResponse({ error: 'Bad request' }, 400)
    })
    expect(await ensureSmartAccountSynced(wallet, acct)).toEqual({ ok: false, status: 400, error: 'Bad request' })
  })

  it('deduplicates concurrent account syncs and waits on in-flight sync before GET', async () => {
    const authSpy = vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)
    const wallet = makeWallet()
    const del = makeDelegate()
    const acct = makeAccount(wallet.account, [])
    const acctWithDel = makeAccount(wallet.account, [del])
    const session: AgentSessionRecord = {
      sessionId: del.id,
      networkId: acct.networkId,
      smartAccount: acct.contractId,
      delegateId: del.id,
      delegatePubkey: del.delegatePubkey,
      maxPerOrder: acct.maxPerOrder,
      remainingCap: acct.budgetCap,
      requiredRightsMask: 1,
      expiresAt: acct.expiresAt,
      active: true,
      createdAt: acct.createdAt,
    }

    let resolvePost!: (res: Response) => void
    const events: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/smart-accounts/') && url.includes('/delegates') && init?.method === 'POST') {
        events.push('POST_DELEGATE')
        return jsonResponse({ id: 'server-del-1' }, 201)
      }
      if (url.includes('/smart-accounts/')) {
        events.push('GET_ACCOUNT')
        return jsonResponse({ contractId: acct.contractId, delegates: [] }, 200)
      }
      if (url.includes('/smart-accounts') && init?.method === 'POST') {
        events.push('POST_ACCOUNT')
        return new Promise<Response>((resolve) => {
          resolvePost = resolve
        })
      }
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const p1 = ensureSmartAccountSynced(wallet, acct)
    const p2 = ensureSmartAccountSynced(wallet, acct)
    const pRec = reconcileSmartAccountWithBackend(wallet, acct)
    const pDel = ensureDelegateSynced(wallet, acctWithDel, del)
    await vi.waitFor(() => expect(events).toEqual(['POST_ACCOUNT']))
    expect(authSpy).toHaveBeenCalledTimes(1)

    resolvePost(jsonResponse({ contractId: acct.contractId, delegates: [] }, 201))
    expect(await p1).toEqual({ ok: true, status: 201 })
    expect(await p2).toEqual({ ok: true, status: 201 })
    expect(await pRec).toEqual({ account: acct, sessionUpdated: false })
    expect(await pDel).toEqual({ ok: true, status: 201, serverDelegateId: 'server-del-1' })
    expect(events).toEqual(['POST_ACCOUNT', 'GET_ACCOUNT', 'POST_DELEGATE'])

    // Different payloads serialize instead of coalescing.
    let resolveFirst!: (res: Response) => void
    const order: string[] = []
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const raw = init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init?.body ?? '{}')
      const body = JSON.parse(raw) as { budgetCap?: string }
      order.push(`START_${body.budgetCap}`)
      if (body.budgetCap === '500000000') {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve
        })
      }
      return jsonResponse({ contractId: acct.contractId, delegates: [] }, 201)
    })
    const diff1 = ensureSmartAccountSynced(wallet, acct)
    const diff2 = ensureSmartAccountSynced(wallet, { ...acct, budgetCap: '600000000' })
    await vi.waitFor(() => expect(order).toEqual(['START_500000000']))
    resolveFirst(jsonResponse({ contractId: acct.contractId, delegates: [] }, 201))
    expect(await diff1).toEqual({ ok: true, status: 201 })
    expect(await diff2).toEqual({ ok: true, status: 201 })
    expect(order).toEqual(['START_500000000', 'START_600000000'])

    // Failed in-flight account sync short-circuits reconcile, ensureDelegateSynced, and autoSyncAgentSession.
    let resolveFail!: (res: Response) => void
    const failEvents: string[] = []
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      failEvents.push(`${init?.method ?? 'GET'}:${String(input)}`)
      return new Promise<Response>((resolve) => {
        resolveFail = resolve
      })
    })
    const failSync = ensureSmartAccountSynced(wallet, acct)
    const failRec = reconcileSmartAccountWithBackend(wallet, acctWithDel)
    const failDel = ensureDelegateSynced(wallet, acctWithDel, del)
    const failAuto = autoSyncAgentSession(wallet, session)
    await vi.waitFor(() => expect(failEvents).toEqual(['POST:/api/v4/smart-accounts']))
    resolveFail(jsonResponse({ error: 'conflict' }, 409))
    expect(await failSync).toEqual({ ok: false, status: 409, error: 'conflict' })
    expect(await failRec).toEqual({ account: acctWithDel, sessionUpdated: false })
    expect(await failDel).toEqual({ ok: false, status: 409, error: 'conflict' })
    expect(await failAuto).toBeNull()
    expect(failEvents).toEqual(['POST:/api/v4/smart-accounts'])

    // Rejected in-flight account sync also prevents follow-up GET/POST.
    let rejectSync!: (err: Error) => void
    const rejEvents: string[] = []
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      rejEvents.push(`${init?.method ?? 'GET'}:${String(input)}`)
      return new Promise<Response>((_resolve, reject) => {
        rejectSync = reject
      })
    })
    const rejSync = ensureSmartAccountSynced(wallet, acct)
    const rejDel = ensureDelegateSynced(wallet, acctWithDel, del)
    await vi.waitFor(() => expect(rejEvents).toEqual(['POST:/api/v4/smart-accounts']))
    rejectSync(new Error('offline'))
    await expect(rejSync).rejects.toThrow('offline')
    expect(await rejDel).toEqual({ ok: false, status: 0, error: 'Smart account sync failed.' })
    expect(rejEvents).toEqual(['POST:/api/v4/smart-accounts'])
  })

  it('syncs delegates via agentFetch and SEP-53 fallback, stops on 401/403, and reconciles canonical server UUIDs into IndexedDB', async () => {
    const authSpy = vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)
    const wallet = makeWallet()
    const localDel = makeDelegate({ id: 'local-del-1', delegatePubkey: '11'.repeat(32) })
    const revokedDel = makeDelegate({ id: 'revoked-del', revokedAt: new Date().toISOString(), active: false })
    const acct = makeAccount(wallet.account, [localDel, revokedDel])
    const session: AgentSessionRecord = {
      sessionId: localDel.id,
      networkId: acct.networkId,
      smartAccount: acct.contractId,
      delegateId: localDel.id,
      delegatePubkey: localDel.delegatePubkey,
      maxPerOrder: acct.maxPerOrder,
      remainingCap: acct.budgetCap,
      requiredRightsMask: 1,
      expiresAt: acct.expiresAt,
      active: true,
      createdAt: acct.createdAt,
    }
    await db.smartAccounts.put(acct)
    await db.agentSessions.put(session)

    const seenAuthHeaders: string[] = []
    const bearerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'server-del-99', delegatePubkey: localDel.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      if (url.includes('/delegates') && init?.method === 'POST') return jsonResponse({ id: 'server-del-99' }, 201)
      return jsonResponse({}, 404)
    })

    // agentFetch path uses provided authenticated fetcher without triggering authorize('agent_read').
    expect(await ensureDelegateSynced(wallet, acct, localDel, bearerFetch)).toEqual({
      ok: true,
      status: 200,
      serverDelegateId: 'server-del-99',
    })
    expect(authSpy).not.toHaveBeenCalled()
    expect(bearerFetch).toHaveBeenCalledTimes(1)

    // Without agentFetch, fetchServerAccount sends X-StemProof-Auth header bound to agent_read.
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        const hdr = new Headers(init?.headers).get('X-StemProof-Auth') ?? ''
        seenAuthHeaders.push(hdr)
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'server-del-99', delegatePubkey: localDel.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      return jsonResponse({}, 404)
    }))

    const rec = await reconcileSmartAccountWithBackend(wallet, acct)
    expect(rec.sessionUpdated).toBe(true)
    expect(rec.account.delegates[0]!.id).toBe('server-del-99')
    expect(await db.agentSessions.get('server-del-99')).toBeTruthy()
    expect(await db.agentSessions.get('local-del-1')).toBeUndefined()
    expect(seenAuthHeaders).toHaveLength(1)
    expect(JSON.parse(atob(seenAuthHeaders[0]!))).toMatchObject({
      wallet: wallet.account,
      nonceId: 'n1',
      signature: 'aa'.repeat(64),
      resourceId: acct.contractId,
    })

    const auto = await autoSyncAgentSession(wallet, session, bearerFetch)
    expect(auto?.delegateId).toBe('server-del-99')

    // 401/403 from GET must fail closed without attempting registration.
    const postSpy = vi.fn(async () => jsonResponse({ ok: true }, 201))
    vi.stubGlobal('fetch', postSpy)
    const unauthFetch = vi.fn(async () => jsonResponse({ error: 'AUTH_REQUIRED' }, 401))
    expect(await ensureDelegateSynced(wallet, acct, localDel, unauthFetch)).toEqual({ ok: false, status: 401 })
    expect(await reconcileSmartAccountWithBackend(wallet, acct, unauthFetch)).toEqual({ account: acct, sessionUpdated: false })
    expect(await autoSyncAgentSession(wallet, session, unauthFetch)).toBeNull()
    expect(postSpy).not.toHaveBeenCalled()

    const forbiddenFetch = vi.fn(async () => jsonResponse({ error: 'FORBIDDEN' }, 403))
    expect(await ensureDelegateSynced(wallet, acct, localDel, forbiddenFetch)).toEqual({ ok: false, status: 403 })
    expect(await autoSyncAgentSession(wallet, session, forbiddenFetch)).toBeNull()
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('autoSyncAgentSession falls back to local DB and returns null when missing', async () => {
    vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)
    const wallet = makeWallet()
    const acct = makeAccount(wallet.account)
    const session: AgentSessionRecord = {
      sessionId: 'missing-1',
      networkId: acct.networkId,
      smartAccount: acct.contractId,
      delegateId: 'missing-1',
      delegatePubkey: '99'.repeat(32),
      maxPerOrder: acct.maxPerOrder,
      remainingCap: acct.budgetCap,
      requiredRightsMask: 1,
      expiresAt: acct.expiresAt,
      active: true,
      createdAt: acct.createdAt,
    }
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 404)))
    expect(await autoSyncAgentSession(wallet, session)).toBeNull()

    await db.smartAccounts.put(acct)
    expect(await autoSyncAgentSession(wallet, session)).toBeNull()

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      if (url.includes('/delegates') && init?.method === 'POST') return jsonResponse({ id: 'created-del-2' }, 201)
      if (url.includes('/smart-accounts') && init?.method === 'POST') return jsonResponse({ ok: true }, 201)
      return jsonResponse({}, 404)
    }))
    const localSession = { ...session, sessionId: acct.delegates[0]!.id, delegateId: acct.delegates[0]!.id, delegatePubkey: acct.delegates[0]!.delegatePubkey }
    const synced = await autoSyncAgentSession(wallet, localSession)
    expect(synced?.delegateId).toBe('created-del-2')

    // Reconcile when server does not yet have the smart account at all (ensureSmartAccountSynced fails -> unchanged)
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      if (url.includes('/smart-accounts/')) return jsonResponse({}, 404)
      return jsonResponse({ error: 'nope' }, 500)
    }))
    const failedRec = await reconcileSmartAccountWithBackend(wallet, acct)
    expect(failedRec.sessionUpdated).toBe(false)
    expect(failedRec.account).toEqual(acct)

    // EnsureDelegateSynced handles error JSON on POST /delegates
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      if (url.includes('/delegates') && init?.method === 'POST') return jsonResponse({ error: 'bad del' }, 400)
      if (url.includes('/smart-accounts/')) return jsonResponse({ contractId: acct.contractId, delegates: [] })
      return jsonResponse({}, 404)
    }))
    expect(await ensureDelegateSynced(wallet, acct, acct.delegates[0]!)).toEqual({
      ok: false,
      status: 400,
      error: 'bad del',
    })

    // Non-JSON error bodies and rejected fetch / IndexedDB catch paths
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      if (url.includes('/delegates') && init?.method === 'POST') return new Response('not-json', { status: 500 })
      if (url.includes('/smart-accounts/')) return new Response('nope', { status: 500 })
      return new Response('not-json', { status: 502 })
    }))
    expect(await ensureSmartAccountSynced(wallet, acct)).toEqual({ ok: false, status: 502 })
    expect(await ensureDelegateSynced(wallet, acct, acct.delegates[0]!)).toEqual({ ok: false, status: 500 })

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/auth/nonce')) return jsonResponse({ nonceId: 'n1', challengeText: 'challenge' })
      if (url.includes('/delegates') && init?.method === 'POST') return new Response('not-json', { status: 500 })
      if (url.includes('/smart-accounts/')) return jsonResponse({ contractId: acct.contractId, delegates: [] })
      return new Response('not-json', { status: 500 })
    }))
    expect(await ensureDelegateSynced(wallet, acct, acct.delegates[0]!)).toEqual({ ok: false, status: 500 })

    // Reconcile and autoSync when fetch throws and Dexie operations reject
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    const getAcctSpy = vi.spyOn(db.smartAccounts, 'get').mockRejectedValueOnce(new Error('idb'))
    expect(await autoSyncAgentSession(wallet, localSession)).toBeNull()
    getAcctSpy.mockRestore()

    const delSessionSpy = vi.spyOn(db.agentSessions, 'delete').mockRejectedValueOnce(new Error('idb'))
    const updAcctSpy = vi.spyOn(db.smartAccounts, 'update').mockRejectedValueOnce(new Error('idb'))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'canonical-id-z', delegatePubkey: acct.delegates[0]!.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      return jsonResponse({}, 404)
    }))
    const synced2 = await autoSyncAgentSession(wallet, localSession)
    expect(synced2?.delegateId).toBe('canonical-id-z')
    delSessionSpy.mockRestore()
    updAcctSpy.mockRestore()

    // Reconcile with fetch rejecting for delegate sync and session get/delete rejecting
    const delGetSpy = vi.spyOn(db.agentSessions, 'get').mockRejectedValueOnce(new Error('idb'))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'canonical-id-y', delegatePubkey: acct.delegates[0]!.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      if (init?.method === 'POST') throw new Error('sync failed')
      return jsonResponse({}, 404)
    }))
    await db.smartAccounts.put(acct)
    const rec2 = await reconcileSmartAccountWithBackend(wallet, acct)
    expect(rec2.account.delegates[0]!.id).toBe('canonical-id-y')
    delGetSpy.mockRestore()

    const delGetOk = vi.spyOn(db.agentSessions, 'get').mockResolvedValueOnce(localSession)
    const delDelFail = vi.spyOn(db.agentSessions, 'delete').mockRejectedValueOnce(new Error('idb'))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'canonical-id-w', delegatePubkey: acct.delegates[0]!.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      return jsonResponse({}, 404)
    }))
    const rec3 = await reconcileSmartAccountWithBackend(wallet, acct)
    expect(rec3.sessionUpdated).toBe(true)
    delGetOk.mockRestore()
    delDelFail.mockRestore()

    // autoSyncAgentSession when ensureDelegateSynced rejects
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) return jsonResponse({ contractId: acct.contractId, delegates: [] })
      throw new Error('post failed')
    }))
    expect(await autoSyncAgentSession(wallet, { ...localSession, delegatePubkey: acct.delegates[0]!.delegatePubkey })).toBeNull()

    // reconcileSmartAccountWithBackend when fetch throws returns unchanged without attempting registration
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network boom')
    }))
    const recErr = await reconcileSmartAccountWithBackend(wallet, acct)
    expect(recErr.sessionUpdated).toBe(false)

    // persistCanonicalDelegateId when db.smartAccounts.get rejects
    const getAcctErr = vi.spyOn(db.smartAccounts, 'get').mockRejectedValueOnce(new Error('idb'))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/smart-accounts/')) {
        return jsonResponse({
          contractId: acct.contractId,
          delegates: [{ id: 'canonical-id-z2', delegatePubkey: acct.delegates[0]!.delegatePubkey, revokedAt: null, active: true }],
        })
      }
      return jsonResponse({}, 404)
    }))
    const syncedZ2 = await autoSyncAgentSession(wallet, { ...localSession, delegatePubkey: acct.delegates[0]!.delegatePubkey })
    expect(syncedZ2?.delegateId).toBe('canonical-id-z2')
    getAcctErr.mockRestore()
  })
})
