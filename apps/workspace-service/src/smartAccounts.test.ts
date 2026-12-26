import { createHash } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { ARRANGEMENT_V4_PQ } from '../../../packages/stellar/src/deployment.ts'
import { mountAuthNonceRoutes } from './authNonce.ts'
import { smartAccountRoutes } from './smartAccounts.ts'

describe('smartAccountRoutes (/api/v4/smart-accounts)', () => {
  it('registers a smart account, adds a delegate, rejects unverified on-chain state, and revokes cleanly', async () => {
    const scope = {
      origin: 'https://stemproof.vercel.app',
      networkId: ARRANGEMENT_V4_PQ.networkId,
      epoch: ARRANGEMENT_V4_PQ.epoch,
    }
    const nonces = new Map<string, {
      wallet: string; action: string; resourceId: string; nonce: string
      expiresAt: Date; origin: string; networkId: string; epoch: string; payloadDigest: string; consumed: boolean
    }>()
    const accounts = new Map<string, Record<string, unknown>>()
    const delegates = new Map<string, Record<string, unknown>>()

    const sql = Object.assign(
      async (strings: TemplateStringsArray, ...vals: unknown[]) => {
        const q = strings.join('?').replace(/\s+/g, ' ').trim().toLowerCase()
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
            const [id, sa] = vals
            const row = delegates.get(String(id))
            if (!row || row.smart_account !== sa) return []
            const acct = accounts.get(String(sa))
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
    let chainDelegateActive: boolean | null = true
    const app = new Hono()
    mountAuthNonceRoutes(app, sql, scope, '/api/v4/auth/nonce')
    app.route('/api/v4/smart-accounts', smartAccountRoutes(sql, {
      scope,
      verifyOnChainAccount: async () => chainAccountOk,
      verifyOnChainDelegate: async (_sa, _pk, expected) => chainDelegateActive === expected,
    }))

    const owner = Keypair.random()
    const contractId = StrKey.encodeContract(Buffer.alloc(32, 0x42))
    const asset = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
    const campaignId = '1'.repeat(64)
    const rootPubkeyHex = '04' + 'a'.repeat(128)
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString()

    async function signAction(action: string, resourceId: string, payloadDigest: string) {
      const nonceRes = await app.request('/api/v4/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: owner.publicKey(),
          action,
          resourceId,
          payloadDigest,
          deploymentEpoch: scope.epoch,
        }),
      })
      expect(nonceRes.status).toBe(200)
      const { nonceId, challengeText } = (await nonceRes.json()) as { nonceId: string; challengeText: string }
      const sig = Buffer.from(
        owner.sign(
          createHash('sha256')
            .update('Stellar Signed Message:\n' + challengeText)
            .digest(),
        ),
      ).toString('hex')
      return { nonceId, authSignature: sig }
    }

    const createDigest = createHash('sha256')
      .update(`${contractId}:${campaignId}:${rootPubkeyHex}:${asset}:15000000:10000000:${expiresAt}`)
      .digest('hex')

    // Reject if on-chain budget readback fails.
    chainAccountOk = false
    const badAuth = await signAction('register_smart_account', contractId, createDigest)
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

    // Register successfully when on-chain readback confirms.
    chainAccountOk = true
    const okAuth = await signAction('register_smart_account', contractId, createDigest)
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

    // Add delegate.
    const delegatePubkey = '9'.repeat(64)
    const delDigest = createHash('sha256')
      .update(`${contractId}:${delegatePubkey}:supervisor_agent:15000000:10000000:1:${expiresAt}`)
      .digest('hex')
    const delAuth = await signAction('add_delegate', contractId, delDigest)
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
    const dupAuth = await signAction('add_delegate', contractId, delDigest)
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
    const editorAuth = await signAction('add_delegate', contractId, editorDigest)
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
    const revAuth1 = await signAction('revoke_delegate', delBody.id, revDigest)
    const revFail = await app.request(`/api/v4/smart-accounts/${contractId}/delegates/${delBody.id}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerWallet: owner.publicKey(), ...revAuth1 }),
    })
    expect(revFail.status).toBe(409)

    // Confirm revoke when on-chain readback reports inactive.
    chainDelegateActive = false
    const revAuth2 = await signAction('revoke_delegate', delBody.id, revDigest)
    const revOk = await app.request(`/api/v4/smart-accounts/${contractId}/delegates/${delBody.id}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerWallet: owner.publicKey(), ...revAuth2 }),
    })
    expect(revOk.status).toBe(200)
    expect(((await revOk.json()) as { active: boolean }).active).toBe(false)

    // GET list reflects revoked delegate.
    const listRes = await app.request(`/api/v4/smart-accounts?campaignId=${campaignId}`)
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as { accounts: { delegates: { id: string; active: boolean; revokedAt: string | null }[] }[] }
    const supervisorRow = listBody.accounts[0]?.delegates.find((d) => d.id === delBody.id)
    expect(supervisorRow?.active).toBe(false)
    expect(supervisorRow?.revokedAt).toBeTruthy()
  })
})
