import { createHash, randomBytes } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { ARRANGEMENT_V4_PQ } from '../../../packages/stellar/src/deployment.ts'
import { mountAuthNonceRoutes } from './authNonce.ts'
import { smartAccountRoutes, type ExpectedSmartAccountState } from './smartAccounts.ts'

describe('smartAccountRoutes (/api/v4/smart-accounts)', () => {
  it('enforces auth on reads, strict owner checks (including null owner_wallet), full on-chain account verification, and revokes cleanly', async () => {
    const scope = {
      origin: 'https://stemproof.vercel.app',
      networkId: ARRANGEMENT_V4_PQ.networkId,
      epoch: ARRANGEMENT_V4_PQ.epoch,
    }
    const nonces = new Map<string, {
      wallet: string; action: string; resourceId: string; nonce: string
      expiresAt: Date; origin: string; networkId: string; epoch: string; payloadDigest: string; consumed: boolean
    }>()
    const sessions = new Map<string, { wallet: string; expiresAt: Date }>()
    const accounts = new Map<string, Record<string, unknown>>()
    const delegates = new Map<string, Record<string, unknown>>()

    const sql = Object.assign(
      async (strings: TemplateStringsArray, ...vals: unknown[]) => {
        const q = strings.join('?').replace(/\s+/g, ' ').trim().toLowerCase()
        if (q.includes('from studio_sessions')) {
          const s = sessions.get(String(vals[0]))
          if (!s || s.expiresAt.getTime() <= Date.now()) return []
          return [{ wallet: s.wallet }]
        }
        if (q.startsWith('insert into action_nonces')) {
          const [id, wallet, action, resourceId, nonce, expiresAt, origin, networkId, epoch, payloadDigest] = vals
          nonces.set(String(id), {
            wallet: String(wallet), action: String(action), resourceId: String(resourceId),
            nonce: String(nonce), expiresAt: new Date(String(expiresAt)),
            origin: String(origin), networkId: String(networkId), epoch: String(epoch),
            payloadDigest: String(payloadDigest), consumed: false,
          })
          return []
        }
        if (q.includes('from action_nonces') && q.startsWith('select')) {
          const [id, wallet, action, resourceId, origin, networkId, epoch, payloadDigest] = vals
          const n = nonces.get(String(id))
          if (!n || n.consumed || n.wallet !== wallet || n.action !== action || n.resourceId !== resourceId ||
              n.origin !== origin || n.networkId !== networkId || n.epoch !== epoch || n.payloadDigest !== payloadDigest) {
            return []
          }
          return [{
            nonce: n.nonce, expires_at: n.expiresAt, origin: n.origin,
            network_id: n.networkId, deployment_epoch: n.epoch, payload_digest: n.payloadDigest,
          }]
        }
        if (q.startsWith('update action_nonces')) {
          const n = nonces.get(String(vals[0]))
          if (!n || n.consumed) return []
          n.consumed = true
          return [{ id: String(vals[0]) }]
        }
        if (q.startsWith('insert into campaign_smart_accounts')) {
          const [contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex, asset, budget_cap, max_per_order, expires_at, status] = vals
          if (accounts.has(String(contract_id))) return []
          accounts.set(String(contract_id), {
            contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
            asset, budget_cap, max_per_order, expires_at, status, created_at: new Date(),
          })
          return [{ contract_id }]
        }
        if (q.includes('from campaign_smart_accounts')) {
          if (q.includes('and contract_id =')) {
            const [networkId, contractId] = vals
            const row = accounts.get(String(contractId))
            return row && row.network_id === networkId ? [row] : []
          }
          if (q.includes('and owner_wallet =') && q.includes('and campaign_id =')) {
            const [networkId, ownerWallet, campaignId] = vals
            return [...accounts.values()].filter(
              (r) => r.network_id === networkId && r.owner_wallet === ownerWallet && r.campaign_id === campaignId,
            )
          }
          if (q.includes('and owner_wallet =')) {
            const [networkId, ownerWallet] = vals
            return [...accounts.values()].filter(
              (r) => r.network_id === networkId && r.owner_wallet === ownerWallet,
            )
          }
          return [...accounts.values()].filter((r) => r.network_id === vals[0])
        }
        if (q.startsWith('insert into smart_account_delegates')) {
          const [id, smart_account, delegate_pubkey, role, max_per_order, budget_cap, required_rights_mask, human_approval_required_for_private, expires_at] = vals
          delegates.set(String(id), {
            id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
            required_rights_mask, human_approval_required_for_private, expires_at, revoked_at: null, paused_at: null, created_at: new Date(),
          })
          return []
        }
        if (q.includes('from smart_account_delegates')) {
          if (q.includes('delegate_pubkey =') && q.includes('revoked_at is null')) {
            const [sa, pk] = vals
            const match = [...delegates.values()].find(
              (d) => d.smart_account === sa && d.delegate_pubkey === pk && !d.revoked_at,
            )
            return match ? [match] : []
          }
          if (q.includes('where d.id =') || q.includes('where id =')) {
            const [id, sa, networkId] = vals
            const row = delegates.get(String(id))
            if (!row || row.smart_account !== sa) return []
            const acct = accounts.get(String(sa))
            if (networkId !== undefined && acct?.network_id !== networkId) return []
            return [{ ...row, owner_wallet: acct?.owner_wallet ?? null }]
          }
          const arg = vals[0]
          const filterIds = Array.isArray(arg) ? arg : [arg]
          return [...delegates.values()].filter((d) => filterIds.includes(d.smart_account))
        }
        if (q.startsWith('update smart_account_delegates')) {
          const [revoked_at, id] = vals
          const row = delegates.get(String(id))
          if (row && !row.revoked_at) row.revoked_at = revoked_at
          return []
        }
        return []
      },
      { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql) },
    ) as unknown as Parameters<typeof smartAccountRoutes>[0]

    let chainAccountOk = true
    let verifiedExpected: { contractId: string; expected: ExpectedSmartAccountState } | null = null
    let chainDelegateActive: boolean | null = true
    const app = new Hono()
    mountAuthNonceRoutes(app, sql, scope, '/api/v4/auth/nonce')
    app.route('/api/v4/smart-accounts', smartAccountRoutes(sql, {
      scope,
      verifyOnChainAccount: async (contractId, expected) => {
        verifiedExpected = { contractId, expected }
        return chainAccountOk
      },
      verifyOnChainDelegate: async (_sa, _pk, expected) => chainDelegateActive === expected,
    }))

    function createSessionToken(wallet: string): string {
      const token = randomBytes(32).toString('hex')
      const digest = createHash('sha256').update(token).digest('hex')
      sessions.set(digest, { wallet, expiresAt: new Date(Date.now() + 3_600_000) })
      return token
    }

    const owner = Keypair.random()
    const stranger = Keypair.random()
    const ownerToken = createSessionToken(owner.publicKey())
    const strangerToken = createSessionToken(stranger.publicKey())
    const ownerHeaders = { Authorization: `Bearer ${ownerToken}` }
    const strangerHeaders = { Authorization: `Bearer ${strangerToken}` }

    const contractId = StrKey.encodeContract(Buffer.alloc(32, 0x42))
    const strangerContractId = StrKey.encodeContract(Buffer.alloc(32, 0x43))
    const orphanContractId = StrKey.encodeContract(Buffer.alloc(32, 0x44))
    const asset = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
    const campaignId = '1'.repeat(64)
    const rootPubkeyHex = '04' + 'a'.repeat(128)
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString()

    async function signAction(signer: Keypair, action: string, resourceId: string, payloadDigest?: string) {
      const nonceRes = await app.request('/api/v4/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: signer.publicKey(),
          action,
          resourceId,
          ...(payloadDigest ? { payloadDigest } : {}),
          deploymentEpoch: scope.epoch,
        }),
      })
      expect(nonceRes.status).toBe(200)
      const { nonceId, challengeText } = (await nonceRes.json()) as { nonceId: string; challengeText: string }
      const sig = Buffer.from(
        signer.sign(
          createHash('sha256')
            .update('Stellar Signed Message:\n' + challengeText)
            .digest(),
        ),
      ).toString('hex')
      return { nonceId, authSignature: sig }
    }

    async function sep53Header(signer: Keypair, action: string, resourceId: string) {
      const { nonceId, authSignature } = await signAction(signer, action, resourceId)
      return {
        'X-StemProof-Auth': Buffer.from(JSON.stringify({
          wallet: signer.publicKey(),
          nonceId,
          signature: authSignature,
          resourceId,
        })).toString('base64'),
      }
    }

    // Seed another owner's account and a legacy owner_wallet = null account with a delegate.
    accounts.set(strangerContractId, {
      contract_id: strangerContractId,
      network_id: scope.networkId,
      owner_wallet: stranger.publicKey(),
      campaign_id: campaignId,
      owner_passkey_id: 'cred-stranger',
      root_pubkey_hex: '04' + 'b'.repeat(128),
      asset,
      budget_cap: '20000000',
      max_per_order: '10000000',
      expires_at: expiresAt,
      status: 'active',
      created_at: new Date(),
    })
    const orphanDelegateId = '33333333-3333-4333-8333-333333333333'
    accounts.set(orphanContractId, {
      contract_id: orphanContractId,
      network_id: scope.networkId,
      owner_wallet: null,
      campaign_id: campaignId,
      owner_passkey_id: 'cred-orphan',
      root_pubkey_hex: '04' + 'c'.repeat(128),
      asset,
      budget_cap: '20000000',
      max_per_order: '10000000',
      expires_at: expiresAt,
      status: 'active',
      created_at: new Date(),
    })
    delegates.set(orphanDelegateId, {
      id: orphanDelegateId,
      smart_account: orphanContractId,
      delegate_pubkey: '7'.repeat(64),
      role: 'supervisor_agent',
      max_per_order: '5000000',
      budget_cap: '10000000',
      required_rights_mask: 1,
      human_approval_required_for_private: true,
      expires_at: expiresAt,
      revoked_at: null,
      paused_at: null,
      created_at: new Date(),
    })

    // Unauthenticated GET requests must fail closed with 401 and private, no-store.
    const unauthList = await app.request('/api/v4/smart-accounts')
    expect(unauthList.status).toBe(401)
    expect(unauthList.headers.get('cache-control')).toBe('private, no-store')
    const unauthDetail = await app.request(`/api/v4/smart-accounts/${strangerContractId}`)
    expect(unauthDetail.status).toBe(401)
    expect(unauthDetail.headers.get('cache-control')).toBe('private, no-store')

    const createDigest = createHash('sha256')
      .update(`${contractId}:${campaignId}:${rootPubkeyHex}:${asset}:15000000:10000000:${expiresAt}`)
      .digest('hex')

    // Reject if on-chain verification fails, and verify all registration fields are passed through.
    chainAccountOk = false
    const badAuth = await signAction(owner, 'register_smart_account', contractId, createDigest)
    const failCreate = await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-1', rootPubkeyHex, asset,
        budgetCap: '15000000', maxPerOrder: '10000000', expiresAt, ...badAuth,
      }),
    })
    expect(failCreate.status).toBe(409)
    expect(verifiedExpected).toEqual({
      contractId,
      expected: {
        asset,
        budgetCap: '15000000',
        maxPerOrder: '10000000',
        rootPubkeyHex,
        expiresAt,
        campaignId,
        ownerPasskeyId: 'cred-1',
      },
    })

    // Register successfully when on-chain readback confirms.
    chainAccountOk = true
    const okAuth = await signAction(owner, 'register_smart_account', contractId, createDigest)
    const createRes = await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-1', rootPubkeyHex, asset,
        budgetCap: '15000000', maxPerOrder: '10000000', expiresAt, ...okAuth,
      }),
    })
    expect(createRes.status).toBe(201)

    // Concurrent duplicate POSTs for the same contract settle as [201, 200] with zero 409s.
    const raceContractId = StrKey.encodeContract(Buffer.alloc(32, 0x55))
    const raceDigest = createHash('sha256')
      .update(`${raceContractId}:${campaignId}:${rootPubkeyHex}:${asset}:15000000:10000000:${expiresAt}`)
      .digest('hex')
    const [raceAuth1, raceAuth2] = await Promise.all([
      signAction(owner, 'register_smart_account', raceContractId, raceDigest),
      signAction(owner, 'register_smart_account', raceContractId, raceDigest),
    ])
    const racePayload = {
      contractId: raceContractId, ownerWallet: owner.publicKey(), campaignId,
      ownerPasskeyId: 'cred-race', rootPubkeyHex, asset,
      budgetCap: '15000000', maxPerOrder: '10000000', expiresAt,
    }
    const [raceRes1, raceRes2] = await Promise.all([
      app.request('/api/v4/smart-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...racePayload, ...raceAuth1 }),
      }),
      app.request('/api/v4/smart-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...racePayload, ...raceAuth2 }),
      }),
    ])
    expect([raceRes1.status, raceRes2.status].sort()).toEqual([200, 201])
    accounts.delete(raceContractId)

    // Idempotent retry with equivalent UTC ISO offset returns 200 with canonical account.
    const equivExpiresAt = expiresAt.replace(/Z$/, '+00:00')
    const retryDigest = createHash('sha256')
      .update(`${contractId}:${campaignId}:${rootPubkeyHex}:${asset}:15000000:10000000:${equivExpiresAt}`)
      .digest('hex')
    const retryAuth = await signAction(owner, 'register_smart_account', contractId, retryDigest)
    const retryRes = await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-1', rootPubkeyHex, asset,
        budgetCap: '15000000', maxPerOrder: '10000000', expiresAt: equivExpiresAt, ...retryAuth,
      }),
    })
    expect(retryRes.status).toBe(200)
    expect(((await retryRes.json()) as { contractId: string; delegates: unknown[] })).toMatchObject({
      contractId,
      delegates: [],
    })

    // Conflicting retries (different owner, null owner_wallet, mismatched field, wrong network) still return 409.
    const strangerRetryAuth = await signAction(stranger, 'register_smart_account', contractId, createDigest)
    expect((await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId, ownerWallet: stranger.publicKey(), campaignId,
        ownerPasskeyId: 'cred-1', rootPubkeyHex, asset,
        budgetCap: '15000000', maxPerOrder: '10000000', expiresAt, ...strangerRetryAuth,
      }),
    })).status).toBe(409)

    const mismatchDigest = createHash('sha256')
      .update(`${contractId}:${campaignId}:${rootPubkeyHex}:${asset}:16000000:10000000:${expiresAt}`)
      .digest('hex')
    const mismatchAuth = await signAction(owner, 'register_smart_account', contractId, mismatchDigest)
    expect((await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-1', rootPubkeyHex, asset,
        budgetCap: '16000000', maxPerOrder: '10000000', expiresAt, ...mismatchAuth,
      }),
    })).status).toBe(409)

    const orphanRetryDigest = createHash('sha256')
      .update(`${orphanContractId}:${campaignId}:${'04' + 'c'.repeat(128)}:${asset}:20000000:10000000:${expiresAt}`)
      .digest('hex')
    const orphanRetryAuth = await signAction(owner, 'register_smart_account', orphanContractId, orphanRetryDigest)
    expect((await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId: orphanContractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-orphan', rootPubkeyHex: '04' + 'c'.repeat(128), asset,
        budgetCap: '20000000', maxPerOrder: '10000000', expiresAt, ...orphanRetryAuth,
      }),
    })).status).toBe(409)

    const otherNetContractId = StrKey.encodeContract(Buffer.alloc(32, 0x66))
    accounts.set(otherNetContractId, {
      contract_id: otherNetContractId,
      network_id: 'f'.repeat(64),
      owner_wallet: owner.publicKey(),
      campaign_id: campaignId,
      owner_passkey_id: 'cred-other',
      root_pubkey_hex: rootPubkeyHex,
      asset,
      budget_cap: '15000000',
      max_per_order: '10000000',
      expires_at: expiresAt,
      status: 'active',
      created_at: new Date(),
    })
    const otherNetDigest = createHash('sha256')
      .update(`${otherNetContractId}:${campaignId}:${rootPubkeyHex}:${asset}:15000000:10000000:${expiresAt}`)
      .digest('hex')
    const otherNetAuth = await signAction(owner, 'register_smart_account', otherNetContractId, otherNetDigest)
    expect((await app.request('/api/v4/smart-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId: otherNetContractId, ownerWallet: owner.publicKey(), campaignId,
        ownerPasskeyId: 'cred-other', rootPubkeyHex, asset,
        budgetCap: '15000000', maxPerOrder: '10000000', expiresAt, ...otherNetAuth,
      }),
    })).status).toBe(409)
    accounts.delete(otherNetContractId)

    // GET list returns only the authenticated owner's accounts (excludes stranger and null owner_wallet).
    const ownerList = await app.request(`/api/v4/smart-accounts?campaignId=${campaignId}`, { headers: ownerHeaders })
    expect(ownerList.status).toBe(200)
    const ownerListBody = (await ownerList.json()) as { accounts: { contractId: string }[] }
    expect(ownerListBody.accounts.map((a) => a.contractId)).toEqual([contractId])

    // GET list without campaignId also works with X-StemProof-Auth bound to 'smart-accounts'.
    const sepList = await app.request('/api/v4/smart-accounts', {
      headers: await sep53Header(owner, 'agent_read', 'smart-accounts'),
    })
    expect(sepList.status).toBe(200)
    expect(((await sepList.json()) as { accounts: { contractId: string }[] }).accounts.map((a) => a.contractId)).toEqual([contractId])

    // GET detail forbids other owners and null owner_wallet without leaking fields, allows owner via Bearer and SEP-53.
    expect((await app.request(`/api/v4/smart-accounts/${contractId}`, { headers: strangerHeaders })).status).toBe(403)
    expect((await app.request(`/api/v4/smart-accounts/${orphanContractId}`, { headers: ownerHeaders })).status).toBe(403)
    expect((await app.request(`/api/v4/smart-accounts/${StrKey.encodeContract(Buffer.alloc(32, 0x99))}`, { headers: ownerHeaders })).status).toBe(404)
    expect((await app.request(`/api/v4/smart-accounts/${contractId}`, { headers: ownerHeaders })).status).toBe(200)
    expect((await app.request(`/api/v4/smart-accounts/${contractId}`, {
      headers: await sep53Header(owner, 'agent_read', contractId),
    })).status).toBe(200)

    // Wrong resourceId binding on X-StemProof-Auth must fail closed with 401.
    expect((await app.request(`/api/v4/smart-accounts/${contractId}`, {
      headers: await sep53Header(owner, 'agent_read', strangerContractId),
    })).status).toBe(401)

    // POST add_delegate and POST revoke on null owner_wallet must fail closed with 403.
    const orphanDelPubkey = '6'.repeat(64)
    const orphanDelDigest = createHash('sha256')
      .update(`${orphanContractId}:${orphanDelPubkey}:supervisor_agent:10000000:5000000:1:${expiresAt}`)
      .digest('hex')
    const orphanDelAuth = await signAction(stranger, 'add_delegate', orphanContractId, orphanDelDigest)
    const orphanAddRes = await app.request(`/api/v4/smart-accounts/${orphanContractId}/delegates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerWallet: stranger.publicKey(), delegatePubkey: orphanDelPubkey, role: 'supervisor_agent',
        maxPerOrder: '5000000', budgetCap: '10000000', requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true, expiresAt, ...orphanDelAuth,
      }),
    })
    expect(orphanAddRes.status).toBe(403)

    const orphanRevDigest = createHash('sha256').update(`${orphanContractId}:${orphanDelegateId}:revoke`).digest('hex')
    const orphanRevAuth = await signAction(stranger, 'revoke_delegate', orphanDelegateId, orphanRevDigest)
    const orphanRevRes = await app.request(`/api/v4/smart-accounts/${orphanContractId}/delegates/${orphanDelegateId}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerWallet: stranger.publicKey(), ...orphanRevAuth }),
    })
    expect(orphanRevRes.status).toBe(403)
    expect(delegates.get(orphanDelegateId)?.revoked_at).toBeNull()

    // Add delegate.
    const delegatePubkey = '9'.repeat(64)
    const delDigest = createHash('sha256')
      .update(`${contractId}:${delegatePubkey}:supervisor_agent:15000000:10000000:1:${expiresAt}`)
      .digest('hex')
    const delAuth = await signAction(owner, 'add_delegate', contractId, delDigest)
    const delRes = await app.request(`/api/v4/smart-accounts/${contractId}/delegates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerWallet: owner.publicKey(), delegatePubkey, role: 'supervisor_agent',
        maxPerOrder: '10000000', budgetCap: '15000000', requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true, expiresAt, ...delAuth,
      }),
    })
    expect(delRes.status).toBe(201)
    const delBody = (await delRes.json()) as { id: string; active: boolean }
    expect(delBody.active).toBe(true)

    // Re-posting the same active delegate returns HTTP 200 idempotently with canonical ID.
    const dupAuth = await signAction(owner, 'add_delegate', contractId, delDigest)
    const dupRes = await app.request(`/api/v4/smart-accounts/${contractId}/delegates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '11111111-1111-4111-8111-111111111111',
        ownerWallet: owner.publicKey(), delegatePubkey, role: 'supervisor_agent',
        maxPerOrder: '10000000', budgetCap: '15000000', requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true, expiresAt, ...dupAuth,
      }),
    })
    expect(dupRes.status).toBe(200)
    expect(((await dupRes.json()) as { id: string }).id).toBe(delBody.id)

    // Posting a distinct delegate with an explicit UUID persists that exact ID.
    const editorPubkey = '8'.repeat(64)
    const explicitId = '22222222-2222-4222-8222-222222222222'
    const editorDigest = createHash('sha256')
      .update(`${contractId}:${editorPubkey}:editor:15000000:10000000:1:${expiresAt}`)
      .digest('hex')
    const editorAuth = await signAction(owner, 'add_delegate', contractId, editorDigest)
    const editorRes = await app.request(`/api/v4/smart-accounts/${contractId}/delegates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: explicitId,
        ownerWallet: owner.publicKey(), delegatePubkey: editorPubkey, role: 'editor',
        maxPerOrder: '10000000', budgetCap: '15000000', requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true, expiresAt, ...editorAuth,
      }),
    })
    expect(editorRes.status).toBe(201)
    expect(((await editorRes.json()) as { id: string }).id).toBe(explicitId)

    // Refuse revoke until on-chain readback confirms revoked.
    const revDigest = createHash('sha256').update(`${contractId}:${delBody.id}:revoke`).digest('hex')
    const revAuth1 = await signAction(owner, 'revoke_delegate', delBody.id, revDigest)
    const revFail = await app.request(`/api/v4/smart-accounts/${contractId}/delegates/${delBody.id}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerWallet: owner.publicKey(), ...revAuth1 }),
    })
    expect(revFail.status).toBe(409)

    // Confirm revoke when on-chain readback reports inactive.
    chainDelegateActive = false
    const revAuth2 = await signAction(owner, 'revoke_delegate', delBody.id, revDigest)
    const revOk = await app.request(`/api/v4/smart-accounts/${contractId}/delegates/${delBody.id}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerWallet: owner.publicKey(), ...revAuth2 }),
    })
    expect(revOk.status).toBe(200)
    expect(((await revOk.json()) as { active: boolean }).active).toBe(false)

    // GET list reflects revoked delegate.
    const listRes = await app.request(`/api/v4/smart-accounts?campaignId=${campaignId}`, { headers: ownerHeaders })
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as { accounts: { delegates: { id: string; active: boolean; revokedAt: string | null }[] }[] }
    const supervisorRow = listBody.accounts[0]?.delegates.find((d) => d.id === delBody.id)
    expect(supervisorRow?.active).toBe(false)
    expect(supervisorRow?.revokedAt).toBeTruthy()
  })
})
