import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import { TESTNET } from '../../packages/stellar/src/deployment.ts'
import { NETWORKS } from '../../packages/stellar/src/identity.ts'
import { describe, expect, test } from 'vitest'
import {
  buildChallengeMessage,
  consumeVerifiedNonce,
  createNonce,
  EMPTY_PAYLOAD_DIGEST,
  verifyChallengeSignature,
  type ChallengeScope,
} from '../../apps/workspace-service/src/authNonce.ts'
import { catalog, type Storage } from '../../apps/workspace-service/src/catalog.ts'

type SqlArg = Parameters<typeof createNonce>[0]

const SCOPE: ChallengeScope = {
  origin: 'http://localhost:5173',
  networkId: TESTNET.networkId,
  epoch: TESTNET.epoch,
}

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
  origin: string
  network_id: string
  deployment_epoch: string
  payload_digest: string
  consumed_at: Date | null
}

function createFakeNonceSql(nowMs = () => Date.now()) {
  const rows = new Map<string, NonceRow>()
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase()
    if (query.startsWith('insert into action_nonces')) {
      const [
        id,
        wallet,
        action,
        resource_id,
        nonce,
        expiresAtIso,
        origin,
        network_id,
        deployment_epoch,
        payload_digest,
      ] = values as [string, string, string, string, string, string, string, string, string, string]
      rows.set(id, {
        id,
        wallet,
        action,
        resource_id,
        nonce,
        expires_at: new Date(expiresAtIso),
        origin,
        network_id,
        deployment_epoch,
        payload_digest,
        consumed_at: null,
      })
      return Promise.resolve([])
    }
    if (query.startsWith('select nonce, expires_at, origin, network_id, deployment_epoch, payload_digest from action_nonces')) {
      const [id, wallet, action, resource_id, origin, network_id, deployment_epoch, payload_digest] =
        values as [string, string, string, string, string, string, string, string]
      const row = rows.get(id)
      if (
        row &&
        row.wallet === wallet &&
        row.action === action &&
        row.resource_id === resource_id &&
        row.origin === origin &&
        row.network_id === network_id &&
        row.deployment_epoch === deployment_epoch &&
        row.payload_digest === payload_digest &&
        row.consumed_at === null &&
        row.expires_at.getTime() > nowMs()
      ) {
        return Promise.resolve([
          {
            nonce: row.nonce,
            expires_at: row.expires_at,
            origin: row.origin,
            network_id: row.network_id,
            deployment_epoch: row.deployment_epoch,
            payload_digest: row.payload_digest,
          },
        ])
      }
      return Promise.resolve([])
    }
    if (query.startsWith('update action_nonces set consumed_at = now()')) {
      const [id, wallet, action, resource_id, origin, network_id, deployment_epoch, payload_digest] =
        values as [string, string, string, string, string, string, string, string]
      const row = rows.get(id)
      if (
        row &&
        row.wallet === wallet &&
        row.action === action &&
        row.resource_id === resource_id &&
        row.origin === origin &&
        row.network_id === network_id &&
        row.deployment_epoch === deployment_epoch &&
        row.payload_digest === payload_digest &&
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
  ;(sql as unknown as { begin: (fn: (tx: SqlArg) => Promise<unknown>) => Promise<unknown> }).begin =
    (fn) => fn(sql)
  return { sql, rows }
}

function signChallenge(pair: Keypair, message: string): string {
  return Buffer.from(pair.signMessage(Buffer.from(message, 'utf8'))).toString('hex')
}

describe('SEP-53 v2 authNonce challenge lifecycle', () => {
  test('issues a scoped 5-minute single-use challenge, verifies SEP-53 v2 signature, and blocks replay and scope mismatches', async () => {
    const pair = Keypair.random()
    const wallet = pair.publicKey()
    const payloadDigest = createHash('sha256').update('payload-body').digest('hex')
    let clock = Math.floor(Date.now() / 1000) * 1000
    const { sql, rows } = createFakeNonceSql(() => clock)

    const created = await createNonce(
      sql,
      {
        wallet,
        action: 'unlist_stem',
        resourceId: 'stem-123',
        payloadDigest,
        deploymentEpoch: SCOPE.epoch,
      },
      SCOPE,
    )
    expect(created.nonceId).toMatch(/^[0-9a-f-]{36}$/)
    expect(created.nonce).toMatch(/^[0-9a-f]{64}$/)
    expect(created.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    expect(created.origin).toBe(SCOPE.origin)
    expect(created.network).toBe(SCOPE.networkId)
    expect(created.epoch).toBe(SCOPE.epoch)
    expect(created.payload).toBe(payloadDigest)
    expect(created.challengeText).toBe(
      buildChallengeMessage({
        origin: SCOPE.origin,
        network: SCOPE.networkId,
        epoch: SCOPE.epoch,
        wallet,
        action: 'unlist_stem',
        resource: 'stem-123',
        payload: payloadDigest,
        nonceId: created.nonceId,
        nonce: created.nonce,
        expiresAt: created.expiresAt,
      }),
    )

    const sig = signChallenge(pair, created.challengeText)
    expect(verifyChallengeSignature(wallet, created.challengeText, sig)).toBe(true)

    // Wrong wallet, action, resource, payload, origin, network, epoch, and tampered sig must fail without consuming.
    const otherPair = Keypair.random()
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet: otherPair.publicKey(),
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: signChallenge(otherPair, created.challengeText),
        },
        SCOPE,
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'update_profile',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        SCOPE,
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-999',
          payloadDigest,
          signature: sig,
        },
        SCOPE,
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest: EMPTY_PAYLOAD_DIGEST,
          signature: sig,
        },
        SCOPE,
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        { ...SCOPE, origin: 'https://evil.example' },
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        { ...SCOPE, networkId: NETWORKS.mainnet.networkId },
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        { ...SCOPE, epoch: 'testnet-other-epoch' },
      ),
    ).toBe(false)
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: '00'.repeat(64),
        },
        SCOPE,
      ),
    ).toBe(false)
    expect(rows.get(created.nonceId)?.consumed_at).toBeNull()

    // First valid consumption succeeds.
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        SCOPE,
      ),
    ).toBe(true)
    expect(rows.get(created.nonceId)?.consumed_at).not.toBeNull()

    // Replay of the same nonce must fail.
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: created.nonceId,
          wallet,
          action: 'unlist_stem',
          resourceId: 'stem-123',
          payloadDigest,
          signature: sig,
        },
        SCOPE,
      ),
    ).toBe(false)

    // Expired nonce must fail.
    const expiring = await createNonce(
      sql,
      {
        wallet,
        action: 'download_original',
        resourceId: 'stem-123',
      },
      SCOPE,
    )
    const expiringSig = signChallenge(pair, expiring.challengeText)
    clock += 5 * 60 * 1000 + 10_000
    expect(
      await consumeVerifiedNonce(
        sql,
        {
          nonceId: expiring.nonceId,
          wallet,
          action: 'download_original',
          resourceId: 'stem-123',
          signature: expiringSig,
        },
        SCOPE,
      ),
    ).toBe(false)
  })

  test('POST /api/v2/auth/nonce returns scoped v2 challenges, rejects epoch mismatch (403) and invalid inputs (400)', async () => {
    const pair = Keypair.random()
    const { sql } = createFakeNonceSql()
    const app = catalog(sql, unusedStorage, SCOPE.origin)

    const okRes = await app.request('/api/v2/auth/nonce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wallet: pair.publicKey(),
        action: 'create_review',
        resourceId: 'proj-1',
        deploymentEpoch: TESTNET.epoch,
      }),
    })
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as {
      nonceId: string
      nonce: string
      challengeText: string
      expiresAt: string
      origin: string
      network: string
      epoch: string
      payload: string
    }
    expect(body.challengeText).toContain('StemProof: authorize v2')
    expect(body.challengeText).toContain(`origin=${SCOPE.origin}`)
    expect(body.challengeText).toContain(`network=${SCOPE.networkId}`)
    expect(body.challengeText).toContain(`epoch=${SCOPE.epoch}`)
    expect(body.challengeText).toContain(`payload=${EMPTY_PAYLOAD_DIGEST}`)

    const wrongEpochRes = await app.request('/api/v2/auth/nonce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wallet: pair.publicKey(),
        action: 'create_review',
        resourceId: 'proj-1',
        deploymentEpoch: 'mainnet-wrong-epoch',
      }),
    })
    expect(wrongEpochRes.status).toBe(403)

    for (const bad of [
      { wallet: 'invalid', action: 'create_review', resourceId: 'proj-1' },
      { wallet: pair.publicKey(), action: 'unknown_action', resourceId: 'proj-1' },
      { wallet: pair.publicKey(), action: 'create_review', resourceId: '' },
      { wallet: pair.publicKey(), action: 'create_review', resourceId: 'proj-1', payloadDigest: 'not-hex' },
    ]) {
      const badRes = await app.request('/api/v2/auth/nonce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bad),
      })
      expect(badRes.status).toBe(400)
    }
  })

  test('rejects signature-bearing GET query string on /original and /reviews', async () => {
    const { sql } = createFakeNonceSql()
    const app = catalog(sql, unusedStorage, SCOPE.origin)
    const origGet = await app.request(
      '/api/v2/stems/00000000-0000-0000-0000-000000000000/original?mode=buyer&signature=' + '00'.repeat(64),
    )
    expect(origGet.status).toBe(404)
    const reviewsGet = await app.request('/api/v2/reviews?signature=' + '00'.repeat(64))
    expect(reviewsGet.status).toBe(404)
  })
})
