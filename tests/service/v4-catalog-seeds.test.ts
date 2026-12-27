import { expect, test } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { Keypair, StrKey } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { CATALOG } from '../../packages/stellar/src/deployment.ts'
import { TESTNET_USDC } from '../../packages/stellar/src/assets.ts'
import { catalog, seedArrangementStems } from '../../apps/workspace-service/src/catalog.ts'
import { dashboardCatalog } from '../setup/dashboard'
import { newDevice } from '../../packages/stellar/src/negotiation.ts'

const hex = (v: Uint8Array) => Buffer.from(v).toString('hex')
const enc = (v: unknown) => Buffer.from(JSON.stringify(v))

test('v4 arrangement seeds persist idempotently, filter by asset, store G-address treasury profiles, and allow negotiation checks', async () => {
  const { db, sql, storage } = await dashboardCatalog()
  const app = catalog(sql, storage, 'http://localhost', CATALOG)
  try {
    await seedArrangementStems(sql, storage)
    await seedArrangementStems(sql, storage)

    const [countRow] = await sql<{ total: number }[]>`
      select count(*)::int as total from catalog_stems where checkout_contract = ${CATALOG.checkout}
    `
    expect(countRow?.total).toBe(83)

    const allRes = await app.request('/api/v2/stems?checkout=1')
    expect(allRes.status).toBe(200)
    const all = (await allRes.json()) as Array<{
      id: string
      title: string
      artistName: string
      seeded: boolean
      pq?: { publicKey: string; walletPqBindingSig: string; pqSig: string }
      grant: {
        asset?: string
        musician: string
        payee: string
        payeeMuxId?: string
        pqKeyId?: string
        allowedFlags: number
      }
      grantSignature: string
    }>
    expect(all).toHaveLength(83)
    for (const row of all) {
      expect(wasm.verifyLicenseGrant(enc(row.grant), Buffer.from(row.grantSignature, 'hex'))).toBe(true)
      if (row.grant.pqKeyId) {
        expect(row.pq).toBeDefined()
        expect(
          wasm.verifyInlineLicenseGrant(
            enc(row.grant),
            Buffer.from(row.pq!.publicKey, 'hex'),
            Buffer.from(row.pq!.walletPqBindingSig, 'hex'),
            Buffer.from(row.pq!.pqSig, 'hex'),
          ),
        ).toBe(true)
      }
    }

    const usdcRes = await app.request('/api/v2/stems?asset=USDC')
    expect(usdcRes.status).toBe(200)
    const usdcRows = (await usdcRes.json()) as typeof all
    expect(usdcRows).toHaveLength(7)
    expect(usdcRows.every((r) => r.grant.asset === TESTNET_USDC.contractId)).toBe(true)

    const xlmRes = await app.request('/api/v2/stems?asset=XLM')
    expect(xlmRes.status).toBe(200)
    const xlmRows = (await xlmRes.json()) as typeof all
    expect(xlmRows).toHaveLength(76)
    expect(xlmRows.every((r) => r.grant.asset === CATALOG.nativeSac)).toBe(true)

    const negotiable = all.filter((r) => !r.seeded)
    expect(negotiable.map((r) => r.title).sort()).toEqual(['Amber Snare', 'Velvet Bass'])

    // Verify W-address treasury profiles are keyed by the musician's classic G-address.
    const treasury = all.find((r) => r.title === 'Vault Kick')!
    expect(treasury.grant.payeeMuxId).toBe('81001')
    expect(treasury.grant.payee.startsWith('W')).toBe(true)
    const treasuryOwner = StrKey.encodeEd25519PublicKey(Buffer.from(treasury.grant.musician, 'hex'))
    const profileRes = await app.request(`/api/v2/musicians/${treasuryOwner}`)
    expect(profileRes.status).toBe(200)
    const profileData = (await profileRes.json()) as {
      profile: { wallet: string; displayName: string }
      stems: Array<{ title: string }>
    }
    expect(profileData.profile.wallet).toBe(treasuryOwner)
    expect(profileData.profile.displayName).toBe('Northstar Label')
    expect(profileData.stems.map((s) => s.title)).toContain('Vault Kick')

    // Confirm negotiable seeded=false rows pass the permissions eligibility SQL check
    // (hitting missing inbox key 400 instead of 403 Recording unavailable).
    const buyer = Keypair.random()
    const artist = Keypair.random()
    const buyerDev = await newDevice(buyer.publicKey(), async (msg) => hex(buyer.signMessage(Buffer.from(msg))))
    const artistDev = await newDevice(artist.publicKey(), async (msg) => hex(artist.signMessage(Buffer.from(msg))))
    const payload = JSON.stringify({
      kind: 'license_request',
      request: {
        stemId: negotiable[0]!.id,
        campaignId: randomBytes(32).toString('hex'),
        recipientId: randomBytes(32).toString('hex'),
        buyerKey: buyerDev.binding,
        artistKey: artistDev.binding,
        ciphertext: Buffer.alloc(64, 7).toString('base64'),
        proposal: { validUntil: String(Math.floor(Date.now() / 1000) + 3600), confidentialMode: false },
      },
    })
    const resourceId = createHash('sha256').update(payload).digest('hex')
    const { nonceId, challengeText } = await (
      await app.request('/api/v2/auth/nonce', {
        method: 'POST',
        body: JSON.stringify({ wallet: buyer.publicKey(), action: 'license_request', resourceId, payloadDigest: resourceId }),
      })
    ).json()
    const permRes = await app.request('/api/v2/permissions', {
      method: 'POST',
      body: JSON.stringify({
        wallet: buyer.publicKey(),
        nonceId,
        signature: hex(buyer.signMessage(Buffer.from(challengeText))),
        payload,
      }),
    })
    expect(permRes.status).toBe(400)
    expect((await permRes.json()).error).toBe('Invalid inbox keys')
  } finally {
    await db.close()
  }
}, 30000)
