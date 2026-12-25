import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { Keypair } from '@stemproof/stellar'
import * as settlement from '../../packages/stellar/src/lookup.ts'
import { dashboardCatalog } from '../setup/dashboard.ts'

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
