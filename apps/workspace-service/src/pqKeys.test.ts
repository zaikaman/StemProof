import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { initSync, pqKeyFromSeed, pqPopMessage, pqSign, pqWalletBindMessage } from '../../../generated/stemproof.js'
import { ARRANGEMENT_V4_PQ, CATALOG } from '../../../packages/stellar/src/deployment.ts'
import { mountAuthNonceRoutes } from '../src/authNonce.ts'
import { pqKeysRoutes } from '../src/pqKeys.ts'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

describe('pqKeys routes (/api/v4/pq-keys)', () => {
  it('validates POST, GET list, GET single, and idempotent PATCH registration', async () => {
    const scope = {
      origin: 'https://stemproof.vercel.app',
      networkId: CATALOG.networkId,
      epoch: CATALOG.epoch,
    }
    const nonces = new Map<string, {
      wallet: string; action: string; resourceId: string; nonce: string
      expiresAt: Date; origin: string; networkId: string; epoch: string; payloadDigest: string; consumed: boolean
    }>()
    const bindings = new Map<string, Record<string, unknown>>()

    // Tiny typed SQL double supporting the exact queries in authNonce.ts + pqKeys.ts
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
        if (q.startsWith('insert into pq_key_bindings')) {
          const [owner, networkId, epoch, pqKeyId, pk, bindSig, popSig, reg, tx] = vals
          const k = `${networkId}:${owner}:${pqKeyId}`
          const existing = bindings.get(k)
          if (existing && existing.deployment_epoch === epoch) {
            existing.registered_on_chain = Boolean(existing.registered_on_chain) || Boolean(reg)
            existing.register_tx_hash = existing.register_tx_hash ?? tx
          } else {
            bindings.set(k, {
              deployment_epoch: epoch, pq_key_id: pqKeyId, algorithm: 'ML-DSA-44', public_key_bytes: pk,
              wallet_binding_sig: bindSig, pop_sig_bytes: popSig, registered_on_chain: Boolean(reg),
              register_tx_hash: tx, created_at: new Date(),
            })
          }
          return []
        }
        if (q.includes('from pq_key_bindings') && q.includes('and pq_key_id =')) {
          const [networkId, epoch, owner, pqKeyId] = vals
          const row = bindings.get(`${networkId}:${owner}:${pqKeyId}`)
          return row && row.deployment_epoch === epoch ? [row] : []
        }
        if (q.includes('from pq_key_bindings')) {
          const [networkId, epoch, owner] = vals
          return [...bindings.entries()]
            .filter(([k, v]) => k.startsWith(`${networkId}:${owner}:`) && v.deployment_epoch === epoch)
            .map(([, v]) => v)
        }
        if (q.startsWith('update pq_key_bindings')) {
          const [tx, networkId, epoch, owner, pqKeyId] = vals
          const row = bindings.get(`${networkId}:${owner}:${pqKeyId}`)
          if (row && row.deployment_epoch === epoch) {
            row.registered_on_chain = true
            row.register_tx_hash = row.register_tx_hash ?? tx
          }
          return []
        }
        return []
      },
      { begin: async <T>(fn: (tx: unknown) => Promise<T>) => fn(sql) },
    )

    const app = new Hono()
    mountAuthNonceRoutes(app, sql as never, scope, '/api/v4/auth/nonce')
    async function authorizeKey(payloadDigest: string) {
      const response = await app.request('/api/v4/auth/nonce', {
        method: 'POST',
        body: JSON.stringify({ wallet: wallet.publicKey(), action: 'register_pq_key',
          resourceId: info.keyId, deploymentEpoch: scope.epoch, payloadDigest }),
      })
      expect(response.status).toBe(200)
      return await response.json() as { nonceId: string; challengeText: string }
    }
    app.route('/api/v4/pq-keys', pqKeysRoutes(sql as never, {
      scope,
      contractId: CATALOG.checkout,
      verifyOnChain: async (_owner, _kid, _pk, tx) => tx === 'aa'.repeat(32),
    }))

    const wallet = Keypair.random()
    const seed = new Uint8Array(32).fill(55)
    const info = JSON.parse(pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
    const pubkey = Buffer.from(info.publicKey, 'hex')
    const netBytes = Buffer.from(scope.networkId, 'hex')
    const contractBytes = StrKey.decodeContract(CATALOG.checkout)
    const ownerBytes = StrKey.decodeEd25519PublicKey(wallet.publicKey())
    const kidBytes = Buffer.from(info.keyId, 'hex')

    // Pre-seed a legacy v4-pq binding with the same key ID and verify epoch isolation + reset on re-POST.
    bindings.set(`${scope.networkId}:${wallet.publicKey()}:${info.keyId}`, {
      deployment_epoch: ARRANGEMENT_V4_PQ.epoch, pq_key_id: info.keyId, algorithm: 'ML-DSA-44',
      public_key_bytes: pubkey, wallet_binding_sig: '00'.repeat(64), pop_sig_bytes: Buffer.alloc(2420),
      registered_on_chain: true, register_tx_hash: 'bb'.repeat(32), created_at: new Date(),
    })
    const emptyList = await (await app.request(`/api/v4/pq-keys/${wallet.publicKey()}`)).json() as { keys: unknown[] }
    expect(emptyList.keys).toHaveLength(0)

    const bindMsg = pqWalletBindMessage(netBytes, contractBytes, ownerBytes, kidBytes)
    const walletBindingSig = Buffer.from(wallet.sign(Buffer.from(bindMsg))).toString('hex')
    const popMsg = pqPopMessage(netBytes, contractBytes, ownerBytes, kidBytes)
    const popSig = Buffer.from(pqSign(seed, popMsg, new TextEncoder().encode('StemProof/v4/pq_key_pop')))

    const postDigest = createHash('sha256').update(Buffer.concat([pubkey, popSig])).digest('hex')
    const n1 = await authorizeKey(postDigest)
    const sig1 = Buffer.from(wallet.signMessage(Buffer.from(n1.challengeText, 'utf8'))).toString('hex')

    const postRes = await app.request('/api/v4/pq-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        owner: wallet.publicKey(),
        pqKeyId: info.keyId,
        publicKeyB64: pubkey.toString('base64'),
        walletBindingSig,
        popSigB64: popSig.toString('base64'),
        nonceId: n1.nonceId,
        authSignature: sig1,
      }),
    })
    if (postRes.status !== 201) {
      throw new Error(`POST failed ${postRes.status}: ${await postRes.text()}`)
    }
    expect(postRes.status).toBe(201)

    const listRes = await app.request(`/api/v4/pq-keys/${wallet.publicKey()}`)
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json() as { keys: Array<{ pqKeyId: string; registeredOnChain: boolean; registerTxHash: string | null }> }
    expect(listJson.keys[0]?.pqKeyId).toBe(info.keyId)
    expect(listJson.keys[0]?.registeredOnChain).toBe(false)
    expect(listJson.keys[0]?.registerTxHash).toBeNull()

    const singleRes = await app.request(`/api/v4/pq-keys/${wallet.publicKey()}/${info.keyId}`)
    expect(singleRes.status).toBe(200)

    const txHash = 'aa'.repeat(32)
    const patchDigest = createHash('sha256').update(`${info.keyId}:${txHash}`).digest('hex')
    const n2 = await authorizeKey(patchDigest)
    const sig2 = Buffer.from(wallet.signMessage(Buffer.from(n2.challengeText, 'utf8'))).toString('hex')
    const patchRes = await app.request(`/api/v4/pq-keys/${info.keyId}/registration`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner: wallet.publicKey(), registerTxHash: txHash, nonceId: n2.nonceId, authSignature: sig2 }),
    })
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json() as { registeredOnChain: boolean }).registeredOnChain).toBe(true)
  })
})
