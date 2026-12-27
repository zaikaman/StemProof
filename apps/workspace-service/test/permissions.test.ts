// @vitest-environment node
import { Keypair } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import { it, expect } from 'vitest'
import { createNonce } from '../src/authNonce.ts'
import { readFileSync } from 'node:fs'
import { confidentialRecipient } from '../src/reviewEvidence.ts'
import { initSync, pqKeyFromSeed, pqSign, reviewConfidential } from '../../../generated/stemproof.js'
import { mountViewKeys, signedOffer, verifyPermissionPq } from '../src/permissions.ts'
import { PGlite } from '@electric-sql/pglite'
import { makeAdapter } from '../../../tests/setup/dashboard.ts'
import { runAdditiveMigrations } from '../src/migrations/runner.ts'
import { confidentialProfile as profile } from '../../../packages/stellar/src/deployment.ts'
import { randomBytes } from 'node:crypto'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

it('restricts delivery to the current deployment and certified buyer', () => {
  for (const name of ['studio', 'zk-studio']) {
    const receipt = readFileSync('fixtures/confidential/' + name + '.conf')
    const policy = readFileSync(name === 'studio' ? 'fixtures/confidential/policy.json' : 'fixtures/confidential/zk-policy.json')
    const { payer, orderId, payee } = JSON.parse(reviewConfidential(receipt, undefined, policy, readFileSync('fixtures/trust/validators.toml')))
    expect(confidentialRecipient(receipt, orderId, payer)).toBe(name === 'zk-studio')
    expect(confidentialRecipient(receipt, orderId, payee)).toBe(false)
    expect(confidentialRecipient(receipt, randomBytes(32).toString('hex'), payer)).toBe(false)
  }
})

it('binds a private reply to its registered ML-DSA key, signed digest and context', () => {
  const seed = randomBytes(32)
  const { keyId, publicKey } = JSON.parse(pqKeyFromSeed(seed))
  const key = Buffer.from(publicKey, 'hex')
  const digest = randomBytes(32)
  const sign = (scope: string) => Buffer.from(pqSign(seed, digest, Buffer.from(scope))).toString('hex')
  const sig = sign('StemProof/v4/private_grant')
  const d = digest.toString('hex')
  expect(verifyPermissionPq(key, keyId, d, sig)).toBe(true)
  expect(verifyPermissionPq(key, keyId, randomBytes(32).toString('hex'), sig)).toBe(false)
  expect(verifyPermissionPq(key, keyId, d, sign('StemProof/v4/standing_grant'))).toBe(false)
  expect(verifyPermissionPq(key, randomBytes(32).toString('hex'), d, sig)).toBe(false)
})

it('rejects unsealed terms and incomplete PQ attachments', () => {
  const proposal = {
    ciphertext: randomBytes(120).toString('base64'),
    digest: randomBytes(32).toString('hex'),
    confidentialMode: true,
    countered: true,
  }
  const offer = { proposal, signature: '00'.repeat(64) }
  expect(signedOffer.safeParse(offer).success).toBe(true)
  for (const bad of [
    { ...offer, pqSig: '00'.repeat(2420) },
    { ...offer, pqKeyId: '11'.repeat(32) },
    { ...offer, proposal: { ...proposal, price: '123' } },
    { ...offer, proposal: { ...proposal, agreement: 'Terms' } },
    { ...offer, proposal: { ...proposal, ciphertext: '' } },
  ])
    expect(signedOffer.safeParse(bad).success).toBe(false)
})

it('scopes view-key reads to the enrolled wallet and consumes and audits each nonce once', async () => {
  const pg = new PGlite()
  try {
    const sql = makeAdapter(pg, pg)
    await sql.file('apps/workspace-service/src/catalog-schema.sql')
    await sql.file('apps/workspace-service/src/marketplace-schema.sql')
    await runAdditiveMigrations(sql, { target: 'testnet' })
    const app = new Hono()
    const scope = { origin: 'http://localhost', networkId: profile.networkId, epoch: profile.epoch }
    mountViewKeys(app, sql, scope)
    const key = Keypair.random()
    const wallet = key.publicKey()
    const orderId = randomBytes(32).toString('hex')
    const ciphertext = randomBytes(120)
    await sql`insert into confidential_order_metadata(network_id,deployment_epoch,order_id,buyer,recipient,token_contract,commitment_sha256,view_key_ciphertext)
      values(${profile.networkId},${profile.epoch},${orderId},${wallet},${wallet},${profile.assetContract},${orderId},${ciphertext})`
    const url = '/api/v4/deliveries/' + orderId + '/view-key'
    const challenge = async (k: Keypair) => {
      const wallet = k.publicKey()
      const { nonceId, challengeText } = await createNonce(
        sql,
        { wallet, resourceId: orderId, action: 'view_key' },
        scope,
      )
      return JSON.stringify({
        wallet,
        nonceId,
        signature: Buffer.from(k.signMessage(Buffer.from(challengeText))).toString('hex'),
      })
    }
    const post = (body: string) =>
      app.request(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
    const put = (payload: object) => app.request(url, {
      method: 'PUT',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    })
    expect((await put({})).status).toBe(400)
    const unrelated = {
      ...JSON.parse(await challenge(key)),
      receipt: readFileSync('fixtures/confidential/zk-studio.conf', 'base64'),
      recipient: wallet,
      ciphertext: ciphertext.toString('base64'),
    }
    // A read nonce must never authorize writing a wrapped key.
    expect((await put(unrelated)).status).toBe(403)
    const signed = await challenge(key)
    expect((await post(await challenge(Keypair.random()))).status).toBe(403)
    const res = await post(signed)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).toEqual({
      orderId,
      recipient: wallet,
      ciphertext: ciphertext.toString('base64'),
    })
    expect((await post(signed)).status).toBe(403)
    expect((await app.request(url)).status).toBe(404)
    expect(
      (await sql`select allowed from confidential_view_access order by allowed`).map((x) => x.allowed),
    ).toEqual([false, true])
  } finally {
    await pg.close()
  }
}, 90000)
