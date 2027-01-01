import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { Keypair, TESTNET_USDC, TESTNET_XLM, assetGrantDigest, encodeTreasury } from '@stemproof/stellar'
import { ARRANGEMENT, ARRANGEMENT_ASSETS, CATALOG, HISTORICAL_ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
import * as wasm from '@stemproof/generated/stemproof.js'
import * as settlement from '../../packages/stellar/src/lookup.ts'
import { dashboardCatalog, studioCatalog } from '../setup/dashboard.ts'

test('records verified Testnet transfers once and preserves the receipt after retirement', async () => {
  const { db, app, sql } = await dashboardCatalog()
  const { purchase, transactionHash: txHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json','utf8'))
  const capture = JSON.parse(readFileSync('fixtures/receipts/a/capture.json','utf8'))
  const replay = vi.spyOn(settlement, 'lookup').mockImplementation(async (order, hash, digest) =>
    settlement.appliedAttempt(order, { ...capture, txHash: hash, feeBump: false }, digest))
  try {
    const stemIds = (await sql`select id from catalog_stems where grant_signature = any(${purchase.items.map((item: { grantSignature: string }) => item.grantSignature)}::text[]) order by slot`).map(r => r.id)
    const record = () => app.request('/api/v2/orders', { method: 'POST', body: JSON.stringify({ purchase, txHash, stemIds }) })
    expect((await record()).status).toBe(200)
    const [order] = await sql`select item_payouts from license_orders`
    expect(order!.item_payouts).toEqual(stemIds.map((stemId, slot) => ({
      stemId, slot, payee: purchase.items[slot].payee, priceStroops: purchase.items[slot].price,
    })))
    await sql`update catalog_stems set active=false, unlisted_at=now() where id=${stemIds[0]}`
    expect((await record()).status).toBe(200)
    const dashboard = await app.request('/api/v2/musicians/' + purchase.items[0].payee + '/dashboard')
    expect(await dashboard.json()).toMatchObject({
      totalEarnedStroops: purchase.items[0].price, totalSalesCount: 1,
      bestSellers: [{ id: stemIds[0], salesCount: 1, active: false }],
      sales: [{ txHash, ledger: capture.ledger, priceStroops: purchase.items[0].price }],
    })
    const conflict = await app.request('/api/v2/orders', { method: 'POST',
      body: JSON.stringify({ purchase, txHash: '22'.repeat(32), stemIds }) })
    expect(conflict.status, await conflict.text()).toBe(409)
    expect(replay).toHaveBeenCalledTimes(1)
  } finally {
    replay.mockRestore()
    await db.close()
  }
}, 30000)

test('records a settled order even when a recording was unlisted before registration', async () => {
  const { db, app, sql } = await dashboardCatalog()
  const { purchase, transactionHash: txHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json','utf8'))
  const capture = JSON.parse(readFileSync('fixtures/receipts/a/capture.json','utf8'))
  const replay = vi.spyOn(settlement, 'lookup').mockImplementation(async (order, hash, digest) =>
    settlement.appliedAttempt(order, { ...capture, txHash: hash, feeBump: false }, digest))
  try {
    const stemIds = (await sql`select id from catalog_stems where grant_signature = any(${purchase.items.map((item: { grantSignature: string }) => item.grantSignature)}::text[]) order by slot`).map(r => r.id)
    await sql`update catalog_stems set active=false, unlisted_at=now() where id=${stemIds[0]}`
    const record = () => app.request('/api/v2/orders', { method: 'POST', body: JSON.stringify({ purchase, txHash, stemIds }) })
    const response = await record()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ txHash, ledger: capture.ledger })
    const [order] = await sql`select order_id, tx_hash, ledger, campaign_label from license_orders`
    expect(order).toEqual({ order_id: purchase.orderId, tx_hash: txHash, ledger: capture.ledger, campaign_label: '' })
    expect((await record()).status).toBe(200)
    const dashboard = await app.request('/api/v2/musicians/' + purchase.items[0].payee + '/dashboard')
    expect(await dashboard.json()).toMatchObject({
      totalEarnedStroops: purchase.items[0].price, totalSalesCount: 1,
      bestSellers: [{ id: stemIds[0], salesCount: 1, active: false }],
      sales: [{ txHash, ledger: capture.ledger, priceStroops: purchase.items[0].price }],
    })
    expect(replay).toHaveBeenCalledTimes(1)
  } finally {
    replay.mockRestore()
    await db.close()
  }
}, 30000)

test('only the owner can unlist, and a profile signature cannot be replayed', async () => {
  const { app, db, sql } = await dashboardCatalog()
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8'))
  const owner = Keypair.random()
  const wallet = owner.publicKey()
  const send = (path: string, body: unknown, method = 'POST') =>
    app.request('/api/v2/' + path, { method, body: JSON.stringify(body) })
  async function proof(pair: typeof owner, action: string, resourceId: string) {
    const res = await send('auth/nonce', { wallet: pair.publicKey(), action, resourceId })
    const { nonceId, challengeText } = await res.json()
    return { nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') }
  }
  try {
    const [stem] = await sql`update catalog_stems set payee_wallet=${wallet}
      where grant_signature=${seeds[0].grantSignature} returning id`
    const path = 'stems/' + stem!.id + '/unlist'
    const other = Keypair.random()
    expect((await send(path, { wallet: other.publicKey(), ...await proof(other,'unlist_stem',stem!.id) })).status).toBe(403)
    const profile = { ...await proof(owner,'update_profile',wallet), displayName: 'Mira', bio: '', genres: ['Jazz'] }
    const update = () => send('musicians/' + wallet, profile, 'PUT')
    expect((await update()).status).toBe(200)
    expect((await update()).status).toBe(403)
    await app.request('/api/v2/stems')
    const retire = { wallet, ...await proof(owner,'unlist_stem',stem!.id) }
    expect((await send(path, retire)).status).toBe(200)
    expect((await send(path, retire)).status).toBe(403)
    expect(await (await app.request('/api/v2/stems')).json()).toHaveLength(seeds.length - 1)
    expect(await (await app.request('/api/v2/musicians/' + wallet)).json()).toMatchObject({
      profile: { displayName: 'Mira' }, stems: [],
    })
  } finally { await db.close() }
}, 30000)

test('ranks bestSellersByAsset independently per currency and never mixes XLM stroops with USDC base units', async () => {
  const { db, app, sql } = await studioCatalog()
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
  const randHash = () => randomBytes(32).toString('hex')
  const owner = Keypair.random()
  const ownerWallet = owner.publicKey()
  const buyer = Keypair.random().publicKey()
  const wav = readFileSync('fixtures/audio/drums.wav')
  const { digest: source } = JSON.parse(wasm.importRecording(wav))
  const now = Math.floor(Date.now() / 1000)

  async function publishStem(title: string, price: string, asset: string, index: number, muxId?: string) {
    const agreement = `Terms ${index} for ${title}`
    const payee = muxId ? encodeTreasury(CATALOG.checkout, muxId) : ownerWallet
    const grant = {
      networkId: CATALOG.networkId,
      checkout: CATALOG.checkout,
      nativeSac: CATALOG.nativeSac,
      asset,
      source,
      musician: hex(owner.rawPublicKey()),
      payee,
      ...(muxId ? { payeeMuxId: muxId } : {}),
      minPrice: price,
      validFrom: String(now - 60),
      validUntil: String(now + 86400 * (30 + index)),
      useCode: 1 as const,
      allowedFlags: 127,
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const digestHex = hex(assetGrantDigest(grant))
    const sep53 = createHash('sha256').update('Stellar Signed Message:\nStemProof: publish stem\n' + digestHex).digest()
    const grantSignature = hex(owner.sign(sep53))
    const form = new FormData()
    form.set('metadata', JSON.stringify({ title, artistName: 'Dual Currency', agreement, grant, grantSignature }))
    form.set('audio', new Blob([wav], { type: 'audio/wav' }), `${title}.wav`)
    const res = await app.fetch(new Request('http://localhost/api/v3/stems', { method: 'POST', body: form }))
    expect(res.status, await res.clone().text()).toBe(201)
    const { id } = (await res.json()) as { id: string }
    return { id, payee }
  }

  async function recordSale(stemId: string, payee: string, priceStroops: string, asset: string, ledger: number, muxId?: string) {
    const txHash = randHash()
    const orderId = randHash()
    const payouts = [{ slot: 0, stemId, payee, priceStroops, ...(muxId ? { payeeMuxId: muxId } : {}), asset }]
    await sql`
      insert into license_orders(
        order_id, payer_wallet, order_digest, tx_hash, ledger, stem_ids, total_stroops,
        campaign_label, item_payouts, network_id, deployment_epoch, checkout_contract,
        settlement_asset, settlement_mode, verification_provenance, outer_tx_hash
      ) values (
        ${orderId}, ${buyer}, ${orderId}, ${txHash}, ${ledger}, ${[stemId]}::uuid[], ${priceStroops},
        '', ${JSON.stringify(payouts)}::text::jsonb, ${CATALOG.networkId},
        ${CATALOG.epoch}, ${CATALOG.checkout}, ${asset},
        'plaintext', 'archive_verified', ${txHash}
      )
    `
  }

  try {
    const xlm1 = await publishStem('XLM One', '50000000', TESTNET_XLM.contractId, 1)
    const xlm2 = await publishStem('XLM Two', '40000000', TESTNET_XLM.contractId, 2)
    const xlm3 = await publishStem('XLM Three', '30000000', TESTNET_XLM.contractId, 3)
    const xlm4 = await publishStem('XLM Four', '10000000', TESTNET_XLM.contractId, 4)
    const usdc1 = await publishStem('USDC Top', '25000000', TESTNET_USDC.contractId, 5, '70010')
    const usdc2 = await publishStem('USDC Second', '10000000', TESTNET_USDC.contractId, 6, '70011')

    await recordSale(xlm1.id, xlm1.payee, '50000000', TESTNET_XLM.contractId, 6447301)
    await recordSale(xlm2.id, xlm2.payee, '40000000', TESTNET_XLM.contractId, 6447302)
    await recordSale(xlm3.id, xlm3.payee, '30000000', TESTNET_XLM.contractId, 6447303)
    await recordSale(xlm4.id, xlm4.payee, '10000000', TESTNET_XLM.contractId, 6447304)
    await recordSale(usdc1.id, usdc1.payee, '25000000', TESTNET_USDC.contractId, 6447305, '70010')
    await recordSale(usdc2.id, usdc2.payee, '10000000', TESTNET_USDC.contractId, 6447306, '70011')
    // Cross-asset anomaly row on xlm4 must never sum USDC base units into xlm4's XLM earnedStroops.
    await recordSale(xlm4.id, xlm4.payee, '90000000', TESTNET_USDC.contractId, 6447307)

    const res = await app.request(`/api/v3/musicians/${ownerWallet}/dashboard`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      totalEarnedStroops: string
      totalsByAsset: { XLM: string; USDC: string }
      listings: Array<{ id: string; earnedStroops: string; earnedByAsset: { XLM: string; USDC: string }; salesCount: number }>
      bestSellers: Array<{ id: string; asset: string; earnedStroops: string }>
      bestSellersByAsset: {
        XLM: Array<{ id: string; asset: string; earnedStroops: string; salesCount: number }>
        USDC: Array<{ id: string; asset: string; earnedStroops: string; salesCount: number }>
      }
    }

    expect(body.totalEarnedStroops).toBe('130000000')
    expect(body.totalsByAsset).toEqual({ XLM: '130000000', USDC: '125000000' })
    expect(body.bestSellers.map((s) => s.id)).toEqual([xlm1.id, xlm2.id, xlm3.id])
    expect(body.bestSellers.every((s) => s.asset === 'XLM')).toBe(true)
    expect(body.bestSellersByAsset.XLM.map((s) => ({ id: s.id, earnedStroops: s.earnedStroops, salesCount: s.salesCount }))).toEqual([
      { id: xlm1.id, earnedStroops: '50000000', salesCount: 1 },
      { id: xlm2.id, earnedStroops: '40000000', salesCount: 1 },
      { id: xlm3.id, earnedStroops: '30000000', salesCount: 1 },
    ])
    expect(body.bestSellersByAsset.USDC.map((s) => ({ id: s.id, earnedStroops: s.earnedStroops, salesCount: s.salesCount }))).toEqual([
      { id: xlm4.id, earnedStroops: '90000000', salesCount: 1 },
      { id: usdc1.id, earnedStroops: '25000000', salesCount: 1 },
      { id: usdc2.id, earnedStroops: '10000000', salesCount: 1 },
    ])
    const anomalous = body.listings.find((l) => l.id === xlm4.id)!
    expect(anomalous.earnedStroops).toBe('10000000')
    expect(anomalous.earnedByAsset).toEqual({ XLM: '10000000', USDC: '90000000' })
    expect(anomalous.salesCount).toBe(2)
  } finally {
    await db.close()
  }
}, 30000)

test('musician profile and dashboard include only CATALOG stems and same-contract orders', async () => {
  const { db, app, sql } = await studioCatalog()
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
  const randHash = () => randomBytes(32).toString('hex')
  const owner = Keypair.random()
  const ownerWallet = owner.publicKey()
  const ownerKey = hex(owner.rawPublicKey())
  const buyer = Keypair.random().publicKey()
  const wav = readFileSync('fixtures/audio/drums.wav')
  const { digest: source, frames } = JSON.parse(wasm.importRecording(wav))
  const now = Math.floor(Date.now() / 1000)

  async function publishCatalogStem(title: string, price: string) {
    const agreement = `Catalog terms for ${title}`
    const grant = {
      networkId: CATALOG.networkId,
      checkout: CATALOG.checkout,
      nativeSac: CATALOG.nativeSac,
      asset: TESTNET_XLM.contractId,
      source,
      musician: ownerKey,
      payee: ownerWallet,
      minPrice: price,
      validFrom: String(now - 60),
      validUntil: String(now + 86400 * 30),
      useCode: 1 as const,
      allowedFlags: 127,
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const digestHex = hex(assetGrantDigest(grant))
    const sep53 = createHash('sha256').update('Stellar Signed Message:\nStemProof: publish stem\n' + digestHex).digest()
    const grantSignature = hex(owner.sign(sep53))
    const form = new FormData()
    form.set('metadata', JSON.stringify({ title, artistName: 'Single Epoch', agreement, grant, grantSignature }))
    form.set('audio', new Blob([wav], { type: 'audio/wav' }), `${title}.wav`)
    const res = await app.fetch(new Request('http://localhost/api/v3/stems', { method: 'POST', body: form }))
    expect(res.status, await res.clone().text()).toBe(201)
    const { id } = (await res.json()) as { id: string }
    return id
  }

  async function insertLegacyStem(deployment: typeof HISTORICAL_ARRANGEMENT | typeof ARRANGEMENT | typeof ARRANGEMENT_ASSETS, title: string, price: string, asset: string) {
    const id = randomUUID()
    const agreement = `Legacy terms for ${title}`
    const sig = randomBytes(64).toString('hex')
    await sql`
      insert into catalog_stems(
        id, slot, title, artist_name, genre, musician_key, payee_wallet, source_digest,
        frames, min_price_stroops, allowed_flags, use_code, valid_from, valid_until,
        agreement_text, agreement_digest, grant_signature, network_id, checkout_contract,
        object_key, seeded, channels, deployment_epoch, settlement_asset, payee_kind
      ) values (
        ${id}, ${null}, ${title}, 'Single Epoch', 'Electronic', ${ownerKey}, ${ownerWallet}, ${source},
        ${frames}, ${price}, 127, 1, ${String(now - 60)}, ${String(now + 86400 * 30)},
        ${agreement}, ${hex(wasm.agreementDigest(agreement))}, ${sig}, ${deployment.networkId}, ${deployment.checkout},
        ${'catalog/' + id + '.wav'}, false, 2, ${deployment.epoch}, ${asset}, 'classic_g'
      )
    `
    return id
  }

  async function insertOrder(
    deployment: typeof CATALOG | typeof HISTORICAL_ARRANGEMENT | typeof ARRANGEMENT | typeof ARRANGEMENT_ASSETS,
    stemId: string,
    priceStroops: string,
    asset: string,
    ledger: number,
  ) {
    const txHash = randHash()
    const orderId = randHash()
    const payouts = [{ slot: 0, stemId, payee: ownerWallet, priceStroops, asset }]
    await sql`
      insert into license_orders(
        order_id, payer_wallet, order_digest, tx_hash, ledger, stem_ids, total_stroops,
        campaign_label, item_payouts, network_id, deployment_epoch, checkout_contract,
        settlement_asset, settlement_mode, verification_provenance, outer_tx_hash
      ) values (
        ${orderId}, ${buyer}, ${orderId}, ${txHash}, ${ledger}, ${[stemId]}::uuid[], ${priceStroops},
        '', ${JSON.stringify(payouts)}::text::jsonb, ${deployment.networkId},
        ${deployment.epoch}, ${deployment.checkout}, ${asset},
        'plaintext', 'archive_verified', ${txHash}
      )
    `
    return { txHash, orderId }
  }

  try {
    const catalogStemId = await publishCatalogStem('Active Catalog Stem', '20000000')
    const catalogOrder = await insertOrder(CATALOG, catalogStemId, '20000000', TESTNET_XLM.contractId, 6450001)

    const histStemId = await insertLegacyStem(HISTORICAL_ARRANGEMENT, 'Historical Stem', '30000000', TESTNET_XLM.contractId)
    await insertOrder(HISTORICAL_ARRANGEMENT, histStemId, '30000000', TESTNET_XLM.contractId, 6335001)

    const prevStemId = await insertLegacyStem(ARRANGEMENT, 'Previous Stem', '40000000', TESTNET_XLM.contractId)
    await insertOrder(ARRANGEMENT, prevStemId, '40000000', TESTNET_XLM.contractId, 6361001)

    const assetsStemId = await insertLegacyStem(ARRANGEMENT_ASSETS, 'Assets Stem', '50000000', TESTNET_USDC.contractId)
    await insertOrder(ARRANGEMENT_ASSETS, assetsStemId, '50000000', TESTNET_USDC.contractId, 6448001)

    // Anomalous cross-contract order referencing the active CATALOG stem from ARRANGEMENT_ASSETS.
    await insertOrder(ARRANGEMENT_ASSETS, catalogStemId, '70000000', TESTNET_USDC.contractId, 6448002)

    const profileRes = await app.request(`/api/v3/musicians/${ownerWallet}`)
    expect(profileRes.status).toBe(200)
    const profileBody = (await profileRes.json()) as {
      stems: Array<{ id: string }>
      stats: { activeCount: number; totalSalesCount: number }
    }
    expect(profileBody.stems.map((s) => s.id)).toEqual([catalogStemId])
    expect(profileBody.stats).toEqual({ activeCount: 1, totalSalesCount: 1 })

    const dashRes = await app.request(`/api/v3/musicians/${ownerWallet}/dashboard`)
    expect(dashRes.status).toBe(200)
    const dash = (await dashRes.json()) as {
      totalListingsCount: number
      totalSalesCount: number
      totalEarnedStroops: string
      totalsByAsset: { XLM: string; USDC: string }
      listings: Array<{ id: string; salesCount: number; earnedStroops: string }>
      sales: Array<{ stemId: string; txHash: string; orderId: string; priceStroops: string }>
      bestSellers: Array<{ id: string; salesCount: number; earnedStroops: string }>
      bestSellersByAsset: {
        XLM: Array<{ id: string; salesCount: number; earnedStroops: string }>
        USDC: Array<{ id: string; salesCount: number; earnedStroops: string }>
      }
    }
    expect(dash.totalListingsCount).toBe(1)
    expect(dash.listings.map((l) => ({ id: l.id, salesCount: l.salesCount, earnedStroops: l.earnedStroops }))).toEqual([
      { id: catalogStemId, salesCount: 1, earnedStroops: '20000000' },
    ])
    expect(dash.sales).toHaveLength(1)
    expect(dash.sales[0]).toMatchObject({
      stemId: catalogStemId,
      txHash: catalogOrder.txHash,
      orderId: catalogOrder.orderId,
      priceStroops: '20000000',
    })
    expect(dash.totalSalesCount).toBe(1)
    expect(dash.totalEarnedStroops).toBe('20000000')
    expect(dash.totalsByAsset).toEqual({ XLM: '20000000', USDC: '0' })
    expect(dash.bestSellers.map((s) => ({ id: s.id, salesCount: s.salesCount, earnedStroops: s.earnedStroops }))).toEqual([
      { id: catalogStemId, salesCount: 1, earnedStroops: '20000000' },
    ])
    expect(dash.bestSellersByAsset.XLM.map((s) => s.id)).toEqual([catalogStemId])
    expect(dash.bestSellersByAsset.USDC).toEqual([])
  } finally {
    await db.close()
  }
}, 30000)

test('musician endpoints reject invalid wallet strings and contract IDs with a descriptive 400', async () => {
  const { db, app } = await studioCatalog()
  try {
    const contractId = TESTNET_USDC.contractId
    for (const [method, path] of [
      ['GET', '/api/v3/musicians/invalid/dashboard'],
      ['GET', `/api/v3/musicians/${contractId}/dashboard`],
      ['GET', '/api/v2/musicians/invalid'],
      ['PUT', '/api/v2/musicians/invalid'],
    ] as const) {
      const res = await app.request(path, { method })
      expect(res.status, `${method} ${path}`).toBe(400)
      expect(await res.json()).toEqual({
        error: 'Invalid wallet address. Expected a Stellar public key (G...).',
      })
    }
  } finally {
    await db.close()
  }
}, 30000)
