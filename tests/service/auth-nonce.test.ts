import { Buffer } from 'node:buffer'
import { Keypair } from '@stemproof/stellar'
import { describe, expect, test } from 'vitest'
import {
  buildChallengeMessage,
  consumeVerifiedNonce,
  createNonce,
  verifyChallengeSignature,
} from '../../apps/workspace-service/src/authNonce.ts'
import { catalog, type Storage } from '../../apps/workspace-service/src/catalog.ts'

type SqlArg = Parameters<typeof createNonce>[0]

const unusedStorage: Storage = {
  async get() {
    throw new Error('Unexpected storage read')
  },
  async put() {
    throw new Error('Unexpected storage write')
  },
  async remove() {
    throw new Error('Unexpected storage remove')
  },
}

type NonceRow = {
  id: string
  wallet: string
  action: string
  resource_id: string
  nonce: string
  expires_at: Date
  consumed_at: Date | null
}

function createFakeNonceSql(nowMs = () => Date.now()) {
  const rows = new Map<string, NonceRow>()
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase()
    if (query.startsWith('insert into action_nonces')) {
      const [id, wallet, action, resource_id, nonce, expiresAtIso] = values as [
        string,
        string,
        string,
        string,
        string,
        string,
      ]
      rows.set(id, {
        id,
        wallet,
        action,
        resource_id,
        nonce,
        expires_at: new Date(expiresAtIso),
        consumed_at: null,
      })
      return Promise.resolve([])
    }
    if (query.startsWith('select nonce from action_nonces')) {
      const [id, wallet, action, resource_id] = values as [string, string, string, string]
      const row = rows.get(id)
      if (
        row &&
        row.wallet === wallet &&
        row.action === action &&
        row.resource_id === resource_id &&
        row.consumed_at === null &&
        row.expires_at.getTime() > nowMs()
      ) {
        return Promise.resolve([{ nonce: row.nonce }])
      }
      return Promise.resolve([])
    }
    if (query.startsWith('update action_nonces set consumed_at = now()')) {
      const [id, wallet, action, resource_id] = values as [string, string, string, string]
      const row = rows.get(id)
      if (
        row &&
        row.wallet === wallet &&
        row.action === action &&
        row.resource_id === resource_id &&
        row.consumed_at === null &&
        row.expires_at.getTime() > nowMs()
      ) {
        row.consumed_at = new Date(nowMs())
        return Promise.resolve([{ id: row.id }])
      }
      return Promise.resolve([])
    }
    throw new Error('Unexpected SQL query in fake nonce store: ' + query)
  }) as unknown as SqlArg
  return { sql, rows }
}

function signChallenge(pair: Keypair, message: string): string {
  return Buffer.from(pair.signMessage(Buffer.from(message, 'utf8'))).toString('hex')
}

describe('SEP-53 authNonce challenge lifecycle', () => {
  test('issues a 5-minute single-use challenge, verifies SEP-53 signature, and blocks replay', async () => {
    const pair = Keypair.random()
    const wallet = pair.publicKey()
    let clock = Date.now()
    const { sql, rows } = createFakeNonceSql(() => clock)

    const created = await createNonce(sql, {
      wallet,
      action: 'unlist_stem',
      resourceId: 'stem-123',
    })
    expect(created.nonceId).toMatch(/^[0-9a-f-]{36}$/)
    expect(created.nonce).toMatch(/^[0-9a-f]{64}$/)
    expect(created.message).toBe(
      buildChallengeMessage('unlist_stem', wallet, 'stem-123', created.nonce),
    )

    const sig = signChallenge(pair, created.message)
    expect(verifyChallengeSignature(wallet, created.message, sig)).toBe(true)

    // Wrong wallet, wrong action, wrong resource, and tampered signature must not consume the nonce.
    const otherPair = Keypair.random()
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet: otherPair.publicKey(),
        action: 'unlist_stem',
        resourceId: 'stem-123',
        signature: signChallenge(otherPair, created.message),
      }),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet,
        action: 'update_profile',
        resourceId: 'stem-123',
        signature: sig,
      }),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet,
        action: 'unlist_stem',
        resourceId: 'stem-999',
        signature: sig,
      }),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet,
        action: 'unlist_stem',
        resourceId: 'stem-123',
        signature: '00'.repeat(64),
      }),
    ).toBe(false)
    expect(rows.get(created.nonceId)?.consumed_at).toBeNull()

    // First valid consumption succeeds.
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet,
        action: 'unlist_stem',
        resourceId: 'stem-123',
        signature: sig,
      }),
    ).toBe(true)
    expect(rows.get(created.nonceId)?.consumed_at).not.toBeNull()

    // Replay of the same nonce must fail.
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: created.nonceId,
        wallet,
        action: 'unlist_stem',
        resourceId: 'stem-123',
        signature: sig,
      }),
    ).toBe(false)

    // Expired nonce must fail.
    const expiring = await createNonce(sql, {
      wallet,
      action: 'download_original',
      resourceId: 'stem-123',
    })
    const expiringSig = signChallenge(pair, expiring.message)
    clock += 5 * 60 * 1000 + 10_000
    expect(
      await consumeVerifiedNonce(sql, {
        nonceId: expiring.nonceId,
        wallet,
        action: 'download_original',
        resourceId: 'stem-123',
        signature: expiringSig,
      }),
    ).toBe(false)
  })

  test('POST /api/v2/auth/nonce returns 200 for valid payloads and 400 for invalid inputs', async () => {
    const pair = Keypair.random()
    const { sql } = createFakeNonceSql()
    const app = catalog(sql, unusedStorage, 'http://localhost:5173')

    const okRes = await app.request('/api/v2/auth/nonce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wallet: pair.publicKey(),
        action: 'create_review',
        resourceId: 'proj-1',
      }),
    })
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as { nonceId: string; nonce: string; message: string; expiresAt: string }
    expect(body.message).toContain('StemProof: authorize create_review')

    for (const bad of [
      { wallet: 'invalid', action: 'create_review', resourceId: 'proj-1' },
      { wallet: pair.publicKey(), action: 'unknown_action', resourceId: 'proj-1' },
      { wallet: pair.publicKey(), action: 'create_review', resourceId: '' },
    ]) {
      const badRes = await app.request('/api/v2/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bad),
      })
      expect(badRes.status).toBe(400)
    }
  })
})
