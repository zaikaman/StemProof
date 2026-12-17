import 'fake-indexeddb/auto'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { authenticate, canonical } from '@stemproof/ui'
import {
  CHALLENGE_TTL_MS,
  CLOCK_SKEW_MS,
  validateChallengeWindow,
} from './EditorEnrollment'

test('validateChallengeWindow tolerates bounded server clock skew and rejects invalid or expired windows', () => {
  const now = 1_797_484_600_000
  expect(validateChallengeWindow(new Date(now + CHALLENGE_TTL_MS).toISOString(), now)).toBe(true)
  expect(validateChallengeWindow(new Date(now + CHALLENGE_TTL_MS + 2_000).toISOString(), now)).toBe(true)
  expect(validateChallengeWindow(new Date(now + CHALLENGE_TTL_MS + CLOCK_SKEW_MS).toISOString(), now)).toBe(true)
  expect(validateChallengeWindow(new Date(now - CLOCK_SKEW_MS + 1).toISOString(), now)).toBe(true)

  expect(validateChallengeWindow(new Date(now + CHALLENGE_TTL_MS + CLOCK_SKEW_MS + 1).toISOString(), now)).toBe(false)
  expect(validateChallengeWindow(new Date(now - CLOCK_SKEW_MS).toISOString(), now)).toBe(false)
  expect(validateChallengeWindow('not-a-date', now)).toBe(false)
})

test('authenticate tolerates slight forward server clock skew on asOf while rejecting distant future asOf', async () => {
  const policy = readFileSync('fixtures/trust/policy.json', 'utf8')
  const validators = readFileSync('fixtures/trust/validators.toml', 'utf8')
  const keys = generateKeyPairSync('ed25519')
  const root = {
    issuer: 'Skew test',
    publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
  }
  const space = randomUUID()
  const project = randomUUID()
  const issuedAt = Number(JSON.parse(policy).issuedAt) * 1000
  const basePayload = {
    version: 1 as const,
    network: 'testnet' as const,
    space,
    project,
    id: randomUUID(),
    revision: 1,
    issuer: root.issuer,
    issuedAt,
    expires: Date.now() + 86_400_000,
    policy,
    validators,
    revocations: [],
  }

  const nearFuture = { ...basePayload, asOf: Date.now() + 2_000 }
  const nearSig = sign(null, Buffer.from(canonical(nearFuture)), keys.privateKey).toString('hex')
  const managed = await authenticate({ payload: nearFuture, signature: nearSig }, [root], { space, project }, false)
  expect(managed.packet.payload.asOf).toBe(nearFuture.asOf)

  const farFuture = { ...basePayload, asOf: Date.now() + 300_000 }
  const farSig = sign(null, Buffer.from(canonical(farFuture)), keys.privateKey).toString('hex')
  await expect(
    authenticate({ payload: farFuture, signature: farSig }, [root], { space, project }, false),
  ).rejects.toThrow(/Review required/)
})
