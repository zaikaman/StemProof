import { createHash } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import { pqPopMessage, pqVerify, pqWalletBindMessage } from '../../../generated/stemproof.js'

const PQ_CTX_POP = new TextEncoder().encode('StemProof/v4/pq_key_pop')
const PQ_KEY_BYTES = 1312
const PQ_SIG_BYTES = 2420

const registerPqSchema = z.strictObject({
  owner: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v)),
  pqKeyId: z.string().regex(/^[a-f0-9]{64}$/),
  publicKeyB64: z.string().min(1).max(4096),
  walletBindingSig: z.string().regex(/^[a-f0-9]{128}$/),
  popSigB64: z.string().min(1).max(8192),
  registerTxHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  nonceId: z.uuid(),
  authSignature: z.string().regex(/^[a-f0-9]{128}$/),
})

const patchRegistrationSchema = z.strictObject({
  owner: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v)),
  registerTxHash: z.string().regex(/^[a-f0-9]{64}$/),
  nonceId: z.uuid(),
  authSignature: z.string().regex(/^[a-f0-9]{128}$/),
})

export interface PqKeyRouteOptions {
  scope: ChallengeScope
  contractId: string
  verifyOnChain?: (owner: string, keyId: string, expectedPubkeyHex: string, txHash: string) => Promise<boolean>
}

function decodeExactB64(value: string, expectedLength: number): Uint8Array | null {
  try {
    const buf = Buffer.from(value, 'base64')
    if (buf.length !== expectedLength) return null
    return new Uint8Array(buf)
  } catch {
    return null
  }
}

function contractIdBytes(contractId: string): Uint8Array {
  return new Uint8Array(StrKey.decodeContract(contractId))
}

function accountBytes(address: string): Uint8Array {
  return new Uint8Array(StrKey.decodeEd25519PublicKey(address))
}

export function pqKeysRoutes(sql: postgres.Sql, options: PqKeyRouteOptions): Hono {
  const app = new Hono()
  const { scope, contractId } = options
  const networkBytes = new Uint8Array(Buffer.from(scope.networkId, 'hex'))
  const contractBytes = contractIdBytes(contractId)

  app.get('/:owner', async (c) => {
    const owner = c.req.param('owner')
    if (!StrKey.isValidEd25519PublicKey(owner)) {
      return c.json({ error: 'Invalid owner address' }, 400)
    }
    const rows = await sql<{
      pq_key_id: string
      algorithm: string
      registered_on_chain: boolean
      register_tx_hash: string | null
      created_at: Date | string
    }[]>`
      select pq_key_id, algorithm, registered_on_chain, register_tx_hash, created_at
      from pq_key_bindings
      where network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and owner_address = ${owner}
      order by created_at desc
    `
    return c.json({
      owner,
      networkId: scope.networkId,
      keys: rows.map((r) => ({
        pqKeyId: r.pq_key_id,
        algorithm: r.algorithm,
        registeredOnChain: r.registered_on_chain,
        registerTxHash: r.register_tx_hash,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      })),
    })
  })

  app.get('/:owner/:pqKeyId', async (c) => {
    const owner = c.req.param('owner')
    const pqKeyId = c.req.param('pqKeyId')
    if (!StrKey.isValidEd25519PublicKey(owner) || !/^[a-f0-9]{64}$/.test(pqKeyId)) {
      return c.json({ error: 'Invalid owner address or PQ key ID' }, 400)
    }
    const rows = await sql<{
      pq_key_id: string
      algorithm: string
      public_key_bytes: Buffer
      wallet_binding_sig: string
      pop_sig_bytes: Buffer
      registered_on_chain: boolean
      register_tx_hash: string | null
      created_at: Date | string
    }[]>`
      select pq_key_id, algorithm, public_key_bytes, wallet_binding_sig, pop_sig_bytes,
             registered_on_chain, register_tx_hash, created_at
      from pq_key_bindings
      where network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and owner_address = ${owner}
        and pq_key_id = ${pqKeyId}
    `
    const row = rows[0]
    if (!row) return c.json({ error: 'PQ key not found' }, 404)
    return c.json({
      owner,
      networkId: scope.networkId,
      pqKeyId: row.pq_key_id,
      algorithm: row.algorithm,
      publicKeyB64: Buffer.from(row.public_key_bytes).toString('base64'),
      walletBindingSig: row.wallet_binding_sig,
      popSigB64: Buffer.from(row.pop_sig_bytes).toString('base64'),
      registeredOnChain: row.registered_on_chain,
      registerTxHash: row.register_tx_hash,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    })
  })

  app.patch('/:pqKeyId/registration', async (c) => {
    const pqKeyId = c.req.param('pqKeyId')
    if (!/^[a-f0-9]{64}$/.test(pqKeyId)) {
      return c.json({ error: 'Invalid PQ key ID' }, 400)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = patchRegistrationSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid registration update request' }, 400)
    }
    const data = parsed.data
    const payloadDigest = createHash('sha256')
      .update(`${pqKeyId}:${data.registerTxHash}`)
      .digest('hex')
    const authed = await consumeVerifiedNonce(
      sql,
      {
        nonceId: data.nonceId,
        wallet: data.owner,
        action: 'register_pq_key',
        resourceId: pqKeyId,
        payloadDigest,
        signature: data.authSignature,
      },
      scope,
    )
    if (!authed) {
      return c.json({ error: 'Invalid or expired authorization challenge' }, 401)
    }
    const existing = await sql<{
      public_key_bytes: Buffer
      registered_on_chain: boolean
      register_tx_hash: string | null
    }[]>`
      select public_key_bytes, registered_on_chain, register_tx_hash
      from pq_key_bindings
      where network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and owner_address = ${data.owner}
        and pq_key_id = ${pqKeyId}
    `
    const row = existing[0]
    if (!row) return c.json({ error: 'PQ key not found' }, 404)
    if (row.registered_on_chain && row.register_tx_hash === data.registerTxHash) {
      return c.json({
        owner: data.owner,
        pqKeyId,
        registeredOnChain: true,
        registerTxHash: row.register_tx_hash,
      })
    }
    if (!options.verifyOnChain) return c.json({ error: 'Registration verification unavailable' }, 503)
    {
      const expectedHex = Buffer.from(row.public_key_bytes).toString('hex')
      const confirmed = await options.verifyOnChain(data.owner, pqKeyId, expectedHex, data.registerTxHash)
      if (!confirmed) {
        return c.json({ error: 'On-chain get_pq_key readback did not confirm registration' }, 409)
      }
    }
    await sql`
      update pq_key_bindings
      set registered_on_chain = true,
          register_tx_hash = coalesce(register_tx_hash, ${data.registerTxHash})
      where network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and owner_address = ${data.owner}
        and pq_key_id = ${pqKeyId}
    `
    return c.json({
      owner: data.owner,
      pqKeyId,
      registeredOnChain: true,
      registerTxHash: row.register_tx_hash ?? data.registerTxHash,
    })
  })

  app.post('/', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = registerPqSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid PQ key binding request' }, 400)
    }
    const data = parsed.data
    const pubkey = decodeExactB64(data.publicKeyB64, PQ_KEY_BYTES)
    const popSig = decodeExactB64(data.popSigB64, PQ_SIG_BYTES)
    if (!pubkey || !popSig) {
      return c.json({ error: 'Invalid ML-DSA-44 key or PoP signature length' }, 400)
    }
    const computedId = createHash('sha256').update(pubkey).digest('hex')
    if (computedId !== data.pqKeyId) {
      return c.json({ error: 'PQ_KEY_MISMATCH' }, 400)
    }

    const payloadDigest = createHash('sha256')
      .update(Buffer.concat([pubkey, popSig]))
      .digest('hex')
    const authed = await consumeVerifiedNonce(
      sql,
      {
        nonceId: data.nonceId,
        wallet: data.owner,
        action: 'register_pq_key',
        resourceId: data.pqKeyId,
        payloadDigest,
        signature: data.authSignature,
      },
      scope,
    )
    if (!authed) {
      return c.json({ error: 'Invalid or expired authorization challenge' }, 401)
    }

    const ownerBytes = accountBytes(data.owner)
    const keyIdBytes = new Uint8Array(Buffer.from(data.pqKeyId, 'hex'))

    // 1. Verify wallet Ed25519 binding certificate over network/contract/owner/keyId.
    const bindMsg = pqWalletBindMessage(networkBytes, contractBytes, ownerBytes, keyIdBytes)
    let bindOk = false
    try {
      bindOk = Keypair.fromPublicKey(data.owner).verify(
        Buffer.from(bindMsg),
        Buffer.from(data.walletBindingSig, 'hex'),
      )
    } catch {
      bindOk = false
    }
    if (!bindOk) {
      return c.json({ error: 'PQ_KEY_UNBOUND' }, 400)
    }

    // 2. Verify ML-DSA-44 proof-of-possession using the exact RustCrypto WASM verifier.
    const popMsg = pqPopMessage(networkBytes, contractBytes, ownerBytes, keyIdBytes)
    const popOk = pqVerify(pubkey, popMsg, popSig, PQ_CTX_POP)
    if (!popOk) {
      return c.json({ error: 'PQ_MISMATCH' }, 400)
    }

    if (data.registerTxHash && !await options.verifyOnChain?.(
      data.owner, data.pqKeyId, Buffer.from(pubkey).toString('hex'), data.registerTxHash,
    )) return c.json({ error: 'Registration not confirmed' }, 409)
    const registeredOnChain = Boolean(data.registerTxHash)
    await sql`
      insert into pq_key_bindings (
        owner_address, network_id, deployment_epoch, pq_key_id, algorithm,
        public_key_bytes, wallet_binding_sig, pop_sig_bytes, registered_on_chain, register_tx_hash
      )
      values (
        ${data.owner}, ${scope.networkId}, ${scope.epoch}, ${data.pqKeyId}, 'ML-DSA-44',
        ${Buffer.from(pubkey)}, ${data.walletBindingSig}, ${Buffer.from(popSig)},
        ${registeredOnChain}, ${data.registerTxHash ?? null}
      )
      on conflict (network_id, owner_address, pq_key_id)
      do update set
        deployment_epoch = excluded.deployment_epoch,
        wallet_binding_sig = case
          when pq_key_bindings.deployment_epoch = excluded.deployment_epoch
            then pq_key_bindings.wallet_binding_sig
          else excluded.wallet_binding_sig
        end,
        pop_sig_bytes = case
          when pq_key_bindings.deployment_epoch = excluded.deployment_epoch
            then pq_key_bindings.pop_sig_bytes
          else excluded.pop_sig_bytes
        end,
        registered_on_chain = case
          when pq_key_bindings.deployment_epoch = excluded.deployment_epoch
            then pq_key_bindings.registered_on_chain or excluded.registered_on_chain
          else excluded.registered_on_chain
        end,
        register_tx_hash = case
          when pq_key_bindings.deployment_epoch = excluded.deployment_epoch
            then coalesce(pq_key_bindings.register_tx_hash, excluded.register_tx_hash)
          else excluded.register_tx_hash
        end
    `

    return c.json({
      owner: data.owner,
      pqKeyId: data.pqKeyId,
      algorithm: 'ML-DSA-44',
      registeredOnChain,
      registerTxHash: data.registerTxHash ?? null,
    }, 201)
  })

  return app
}
