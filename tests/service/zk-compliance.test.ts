import { reviewCompliance } from '../../packages/privateReview.ts'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { Keypair } from '@stemproof/stellar'
import { briefFor, dealFor } from '../../packages/stellar/src/compliance'
import { commitments } from '../../circuits/private-terms/terms'
import { complianceProfile } from '../../packages/stellar/src/deployment'
import { createNonce } from '../../apps/workspace-service/src/authNonce'
import { mountCompliance } from '../../apps/workspace-service/src/reviewEvidence'
import { dashboardCatalog } from '../setup/dashboard'

test('the independent brief uses all bytes and excludes price and agreement', () => {
  const id = () => randomBytes(32).toString('hex')
  const request = { campaignId: id(), recipientId: id(), salt: id() }
  const offer = { price: '10', floor: '9', flags: 7, validFrom: '100', validUntil: '200', useTime: '100' }
  const brief = briefFor(request)
  for (const field of ['campaignId', 'recipientId', 'salt'] as const) {
    const bytes = Buffer.from(request[field], 'hex')
    bytes[31] = bytes[31]! ^ 1
    expect(briefFor({ ...request, [field]: bytes.toString('hex') })).not.toBe(brief)
  }
  expect(commitments(dealFor(request, id(), offer)).brief).toBe(brief)
  expect(commitments(dealFor(request, id(), { ...offer, price: '11' })).brief).toBe(brief)
  expect(() => dealFor(request, id(), { ...offer, floor: '11' })).toThrow(/minimum/)
  expect(() => dealFor(request, id(), { ...offer, useTime: '200' })).toThrow(/use time/)
})

test(
  'private storage rejects nonbuyers, modified payloads and replayed wallet challenges',
  { timeout: 30_000 },
  async () => {
    const { db, sql, storage, files, app } = await dashboardCatalog()
    try {
      const { networkId, epoch } = complianceProfile
      const scope = { networkId, epoch, origin: 'http://localhost' }
      mountCompliance(app, sql, storage, scope)
      const receipt = readFileSync('fixtures/orbit/compliance/winter.stpf')
      const brief = readFileSync('fixtures/orbit/compliance/winter.txt', 'utf8').trim()
      const { orderId, reason, briefCommitment } = JSON.parse(reviewCompliance(receipt, brief.toUpperCase()))
      expect(briefCommitment).toBe(brief)
      expect(reason).toBe('ZK_PROOF_MATCH')
      const wallet = Keypair.random()
      const payloadDigest = createHash('sha256').update(receipt).digest('hex')
      const { nonceId, challengeText } = await createNonce(
        sql,
        {
          wallet: wallet.publicKey(),
          action: 'zk_proof',
          resourceId: orderId,
          payloadDigest,
        },
        scope,
      )
      const headers = {
        'x-stemproof-wallet': wallet.publicKey(),
        'x-stemproof-brief': brief.toUpperCase(),
        'x-stemproof-nonce': nonceId,
        'x-stemproof-signature': Buffer.from(wallet.signMessage(Buffer.from(challengeText))).toString('hex'),
      }
      const send = (body: Uint8Array, id = orderId) =>
        app.request('/api/v4/orders/' + id + '/zk-proof', {
          method: 'POST',
          headers,
          body: new Uint8Array(body),
        })
      expect((await send(receipt, 'invalid')).status).toBe(400)
      expect((await send(receipt.subarray(0, 1220))).status).toBe(403)
      expect((await send(receipt)).status).toBe(422)
      expect((await send(receipt)).status).toBe(403)
      expect([...files.keys()].some((key) => key.startsWith('zk/'))).toBe(false)
    } finally {
      await db.close()
    }
  },
)
