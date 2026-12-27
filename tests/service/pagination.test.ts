import { describe, expect, test } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { CATALOG } from '../../packages/stellar/src/deployment.ts'
import { catalog } from '../../apps/workspace-service/src/catalog.ts'
import { dashboardCatalog, studioCatalog } from '../setup/dashboard.ts'
import { encodePcmWav } from '../setup/audio-fixtures.ts'

import { newDevice, channel } from '../../packages/stellar/src/negotiation.ts'
const hash = () => randomBytes(32).toString('hex')
const hex = (v: Uint8Array) => Buffer.from(v).toString('hex')

describe('Server-side API pagination', () => {
  test('GET /api/v2/stems returns accurate X-Total-Count, X-Has-More, and disjoint slices', async () => {
    const { app, db } = await studioCatalog()
    try {
      const fullRes = await app.request('/api/v3/stems?checkout=1')
      expect(fullRes.status).toBe(200)
      const all = (await fullRes.json()) as Array<{ id: string }>
      expect(all.length).toBeGreaterThan(20)

      // Moon Gate matches by genre and Last Train by tag.
      const japanese = await app.request('/api/v3/stems?q=japanese')
      const matches = (await japanese.json()) as Array<{ id: string; genre: string }>
      expect(new Set(matches.map((row) => row.genre))).toEqual(new Set(['Japanese', 'City Pop']))
      const page = await app.request('/api/v3/stems?q=japanese&limit=3')
      expect(page.headers.get('X-Total-Count')).toBe(String(matches.length))
      expect(await page.json()).toEqual(matches.slice(0, 3))

      const p1 = await app.request('/api/v3/stems?limit=12&offset=0')
      expect(p1.status).toBe(200)
      expect(p1.headers.get('X-Total-Count')).toBe(String(all.length))
      expect(p1.headers.get('X-Has-More')).toBe('1')
      const rows1 = (await p1.json()) as Array<{ id: string }>
      expect(rows1).toHaveLength(12)

      const p2 = await app.request('/api/v3/stems?limit=12&offset=12')
      expect(p2.status).toBe(200)
      expect(p2.headers.get('X-Total-Count')).toBe(String(all.length))
      const rows2 = (await p2.json()) as Array<{ id: string }>
      expect(rows2).toHaveLength(12)
      expect([...rows1, ...rows2].map((row) => row.id)).toEqual(all.slice(0, 24).map((row) => row.id))

      const lastOffset = Math.floor((all.length - 1) / 12) * 12
      const pLast = await app.request(`/api/v3/stems?limit=12&offset=${lastOffset}`)
      expect(pLast.status).toBe(200)
      expect(pLast.headers.get('X-Has-More')).toBe('0')
      const rowsLast = (await pLast.json()) as Array<{ id: string }>
      expect(rowsLast.length).toBe(all.length - lastOffset)

      // No duplicates across pages
      const seen = new Set([...rows1, ...rows2].map((r) => r.id))
      expect(seen.size).toBe(rows1.length + rows2.length)

      // Invalid pagination parameters rejected with 400
      for (const bad of [
        '/api/v3/stems?limit=0',
        '/api/v3/stems?limit=101',
        '/api/v3/stems?offset=-1',
        '/api/v3/stems?limit=abc',
      ]) {
        expect((await app.request(bad)).status, bad).toBe(400)
      }

      // Past-the-end offset returns empty slice with X-Has-More=0
      const pastEnd = await app.request('/api/v3/stems?limit=12&offset=9999')
      expect(pastEnd.status).toBe(200)
      expect(pastEnd.headers.get('X-Total-Count')).toBe(String(all.length))
      expect(pastEnd.headers.get('X-Has-More')).toBe('0')
      expect(await pastEnd.json()).toEqual([])
    } finally {
      await db.close()
    }
  }, 45000)

  test('GET /api/v2/orders and musicians endpoints paginate cleanly while preserving totals', async () => {
    const { app, db, sql } = await studioCatalog()
    try {
      const stems = await sql<{ id: string; payee_wallet: string }[]>`
        select id, payee_wallet from catalog_stems where checkout_contract = ${CATALOG.checkout} limit 3
      `
      const buyer = Keypair.random().publicKey()
      for (let i = 0; i < 5; i++) {
        await sql`
          insert into license_orders(
            order_id, payer_wallet, order_digest, tx_hash, ledger, stem_ids, total_stroops,
            campaign_label, item_payouts, network_id, deployment_epoch, checkout_contract, settlement_asset
          )
          values(
            ${hash()},
            ${buyer},
            ${hash()},
            ${hash()},
            ${1000 + i},
            ${[stems[0]!.id]}::uuid[],
            '20000000',
            '',
            ${JSON.stringify([{ slot: 0, stemId: stems[0]!.id, payee: stems[0]!.payee_wallet, priceStroops: '20000000' }])}::jsonb,
            ${CATALOG.networkId},
            ${CATALOG.epoch},
            ${CATALOG.checkout},
            ${CATALOG.nativeSac}
          )
        `
      }

      const ordersPage1 = await app.request(
        `/api/v3/orders?payer=${encodeURIComponent(buyer)}&limit=2&offset=0`,
      )
      expect(ordersPage1.status).toBe(200)
      expect(ordersPage1.headers.get('X-Total-Count')).toBe('5')
      expect(ordersPage1.headers.get('X-Has-More')).toBe('1')
      const ordersPage1Rows = (await ordersPage1.json()) as Record<string, unknown>[]
      expect(ordersPage1Rows).toHaveLength(2)
      expect('campaign_label' in ordersPage1Rows[0]!).toBe(false)

      const ordersPage3 = await app.request(
        `/api/v3/orders?payer=${encodeURIComponent(buyer)}&limit=2&offset=4`,
      )
      expect(ordersPage3.status).toBe(200)
      expect(ordersPage3.headers.get('X-Total-Count')).toBe('5')
      expect(ordersPage3.headers.get('X-Has-More')).toBe('0')
      expect(await ordersPage3.json()).toHaveLength(1)

      const payee = stems[0]!.payee_wallet
      const dashRes = await app.request(
        `/api/v3/musicians/${encodeURIComponent(payee)}/dashboard?salesLimit=2&salesOffset=1`,
      )
      expect(dashRes.status).toBe(200)
      const dash = (await dashRes.json()) as {
        sales: unknown[]
        totalSalesCount: number
        totalEarnedStroops: string
        totalListingsCount: number
      }
      expect(dash.sales).toHaveLength(2)
      expect(dash.totalSalesCount).toBeGreaterThanOrEqual(5)
      expect(BigInt(dash.totalEarnedStroops)).toBeGreaterThanOrEqual(100000000n)
      expect(dash.totalListingsCount).toBeGreaterThanOrEqual(1)

      const profileRes = await app.request(`/api/v3/musicians/${encodeURIComponent(payee)}?limit=1&offset=0`)
      expect(profileRes.status).toBe(200)
      const totalActive = Number(profileRes.headers.get('X-Total-Count'))
      expect(totalActive).toBeGreaterThanOrEqual(1)
      expect((await profileRes.json()).stems).toHaveLength(1)
    } finally {
      await db.close()
    }
  }, 45000)

  test('license_inbox returns accurate X-Has-More and X-Total-Count using lookahead', async () => {
    const { db, sql, storage } = await dashboardCatalog()
    const artist = Keypair.random()
    const buyer = Keypair.random()
    const app = catalog(sql, storage, 'http://localhost', CATALOG)
    const post = (path: string, body: unknown) =>
      app.request('/api/v2/' + path, { method: 'POST', body: JSON.stringify(body) })
    async function auth(pair: Keypair, kind: string, data: object) {
      const payload = JSON.stringify({ kind, ...data })
      const resourceId = createHash('sha256').update(payload).digest('hex')
      const wallet = pair.publicKey()
      const { nonceId, challengeText } = await (
        await post('auth/nonce', { wallet, action: kind, resourceId, payloadDigest: resourceId })
      ).json()
      return { wallet, nonceId, signature: hex(pair.signMessage(Buffer.from(challengeText))), payload }
    }
    try {
      const audio = encodePcmWav(new Int16Array([10, 12, 14, 15]), 48000, 1)
      const now = Math.floor(Date.now() / 1000)
      const agreement = 'Campaign distribution and source handoff'
      const grant = {
        networkId: CATALOG.networkId,
        checkout: CATALOG.checkout,
        nativeSac: CATALOG.nativeSac,
        asset: CATALOG.nativeSac,
        musician: hex(artist.rawPublicKey()),
        payee: artist.publicKey(),
        source: JSON.parse(wasm.importRecording(audio)).digest,
        minPrice: '35000000',
        validFrom: String(now - 5),
        validUntil: String(now + 3600),
        allowedFlags: 63,
        useCode: 1,
        agreementDigest: hex(wasm.agreementDigest(agreement)),
      }
      const digest = hex(wasm.licenseGrantDigest(Buffer.from(JSON.stringify(grant))))
      const grantSignature = hex(artist.signMessage(Buffer.from('StemProof: publish stem\n' + digest)))
      const form = new FormData()
      form.set(
        'metadata',
        JSON.stringify({ title: 'Loop', artistName: 'Art', agreement, grant, grantSignature }),
      )
      form.set('audio', new File([new Uint8Array(audio)], 'loop.wav', { type: 'audio/wav' }))
      const { id: stemId } = await (await app.request('/api/v2/stems', { method: 'POST', body: form })).json()

      const proposal = {
        price: '40000000',
        flags: 127,
        validFrom: grant.validFrom,
        validUntil: grant.validUntil,
        agreement,
      }
      const makeDevice = (k: Keypair) =>
        newDevice(k.publicKey(), async (text) => hex(k.signMessage(Buffer.from(text))))
      const alice = await makeDevice(artist)
      const bob = await makeDevice(buyer)
      const keys = { buyerKey: bob.binding, artistKey: alice.binding }
      const outgoing = await channel(bob, buyer.publicKey(), artist.publicKey(), keys)

      expect(
        (
          await post(
            'permissions',
            await auth(artist, 'license_inbox', { offset: 0, publish: alice.binding }),
          )
        ).status,
      ).toBe(200)
      for (let i = 0; i < 3; i++) {
        const request = {
          stemId,
          proposal,
          salt: hash(),
          label: `Campaign ${i + 1}`,
          campaignId: hash(),
          recipientId: hash(),
          commitment: hash(),
        }
        const created = await post(
          'permissions',
          await auth(buyer, 'license_request', { request: await outgoing.request(request) }),
        )
        expect(created.status).toBe(201)
        const { id } = await created.json()
        await post('permissions', await auth(artist, 'license_reply', { id, offer: null }))
      }

      const page1 = await post('permissions', await auth(artist, 'license_inbox', { offset: 0, limit: 2 }))
      expect(page1.status).toBe(200)
      expect(page1.headers.get('X-Total-Count')).toBe('3')
      expect(page1.headers.get('X-Has-More')).toBe('1')
      expect(await page1.json()).toHaveLength(2)

      const page2 = await post('permissions', await auth(artist, 'license_inbox', { offset: 2, limit: 2 }))
      expect(page2.status).toBe(200)
      expect(page2.headers.get('X-Total-Count')).toBe('3')
      expect(page2.headers.get('X-Has-More')).toBe('0')
      expect(await page2.json()).toHaveLength(1)

      // Exact boundary: limit === total => X-Has-More must be '0'
      const exact = await post('permissions', await auth(artist, 'license_inbox', { offset: 0, limit: 3 }))
      expect(exact.status).toBe(200)
      expect(exact.headers.get('X-Total-Count')).toBe('3')
      expect(exact.headers.get('X-Has-More')).toBe('0')
      expect(await exact.json()).toHaveLength(3)
    } finally {
      await db.close()
    }
  }, 45000)
})
