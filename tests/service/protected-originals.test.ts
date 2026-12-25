import { expect, test, vi } from 'vitest'
import * as settlement from '../../packages/stellar/src/lookup'
import { readFileSync } from 'node:fs'
import { Keypair } from '@stemproof/stellar'
import { dashboardCatalog } from '../setup/dashboard'
import { generateCanonicalMonoWav } from '../setup/audio-fixtures'
import { synthesizePreviewWav } from '../../apps/workspace-service/src/previewAudio'

test('auditions preserve timing, mark silence periodically and attenuate high frequencies', () => {
  const silence = generateCanonicalMonoWav(12, 220, 0)
  const preview = synthesizePreviewWav(silence)
  expect(preview.length).toBe(silence.length)
  expect(Buffer.from(preview).equals(synthesizePreviewWav(silence))).toBe(true)
  const samples = new Int16Array(preview.buffer, 44)
  expect(samples.slice(0, 48000).some(Boolean)).toBe(true)
  expect(samples.slice(48000, 96000).some(Boolean)).toBe(false)
  expect(samples.slice(240000).some(Boolean)).toBe(true)
  const peak = (hz: number) => Math.max(...new Int16Array(synthesizePreviewWav(
    generateCanonicalMonoWav(2, hz)).buffer, 44).slice(48000, 49000))
  expect(peak(16000)).toBeLessThan(peak(1000) / 10)
  expect(peak(1000)).toBeGreaterThan(12000)
})

test('public routes only serve previews, originals require a fresh signature and matching entitlement', async () => {
  const { db, sql, app, files } = await dashboardCatalog()
  const owner = Keypair.random(), buyer = Keypair.random()
  const { purchase, transactionHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json','utf8'))
  const capture = JSON.parse(readFileSync('fixtures/receipts/a/capture.json','utf8'))
  try {
    const [stem] = await sql`update catalog_stems set payee_wallet=${owner.publicKey()}
      where grant_signature=${purchase.items[0].grantSignature} returning id`
    const id = stem!.id
    const base = '/api/v2/stems/' + id + '/'
    const original = files.get('catalog/' + id + '.wav')!
    const preview = files.get('previews/' + id + '.wav')!
    expect(Buffer.from(original).equals(preview)).toBe(false)
    for (const route of ['preview', 'audio']) {
      const response = await app.request(base + route)
      expect(response.status).toBe(200)
      expect(Buffer.from(await response.arrayBuffer()).equals(preview)).toBe(true)
    }
    expect((await app.request(base + 'original', { method: 'POST', body: '{}' })).status).toBe(403)
    async function origReq(pair: typeof owner, publisher = false, orderId = purchase.orderId) {
      const wallet = pair.publicKey()
      const challenge = await app.request('/api/v2/auth/nonce', {
        method: 'POST', body: JSON.stringify({ wallet, action: 'download_original', resourceId: id }),
      })
      const { nonceId, challengeText } = await challenge.json()
      const signature = Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex')
      return {
        url: base + 'original',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nonceId, signature, ...(publisher ? { mode: 'publisher', wallet } : { mode: 'buyer', payer: wallet, orderId }),
          }),
        },
      }
    }
    const fetchOrig = (req: { url: string; init: RequestInit }) => app.request(req.url, req.init)
    expect((await fetchOrig(await origReq(buyer, true))).status).toBe(403)
    expect((await fetchOrig(await origReq(buyer))).status).toBe(403)
    const publisher = await origReq(owner, true)
    expect((await fetchOrig(publisher)).status).toBe(200)
    expect((await fetchOrig(publisher)).status).toBe(403)
    const signatures = purchase.items.map((item: { grantSignature: string }) => item.grantSignature)
    const stemIds = (await sql`select id from catalog_stems where grant_signature = any(${signatures}::text[]) order by slot`).map(row => row.id)
    const replay = vi.spyOn(settlement, 'lookup').mockImplementation(async (order, txHash, digest) =>
      settlement.appliedAttempt(order, { ...capture, txHash, feeBump: false }, digest))
    try {
      const recorded = await app.request('/api/v2/orders', {
        method: 'POST', body: JSON.stringify({ purchase, txHash: transactionHash, stemIds }),
      })
      expect(recorded.status).toBe(200)
    } finally { replay.mockRestore() }
    expect((await fetchOrig(await origReq(buyer))).status).toBe(403)
    // The historical payer's private key is unavailable. Substitute only the wallet in the isolated cache.
    await sql`update license_orders set payer_wallet=${buyer.publicKey()} where order_id=${purchase.orderId}`
    await sql`update catalog_stems set active=false, unlisted_at=now() where id=${id}`
    expect((await fetchOrig(await origReq(buyer, false, '00'.repeat(32)))).status).toBe(403)
    const paid = await fetchOrig(await origReq(buyer))
    expect(paid.status).toBe(200)
    expect(paid.headers.get('cache-control')).toContain('no-store')
    expect(Buffer.from(await paid.arrayBuffer()).equals(original)).toBe(true)
    files.set('catalog/' + id + '.wav', preview)
    expect((await fetchOrig(await origReq(buyer))).status).toBe(503)
    await sql`update license_orders set stem_ids=array_remove(stem_ids, ${id}::uuid)`
    expect((await fetchOrig(await origReq(buyer))).status).toBe(403)
  } finally { await db.close() }
}, 30000)

test('failed publication leaves no orphan files and a swapped preview cannot leak the original', async () => {
  const { db, sql, app, files } = await dashboardCatalog()
  try {
    const [seed] = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8'))
    const { audio: _audio, ...metadata } = seed
    const before = [...files.keys()]
    const data = new FormData()
    data.set('metadata', JSON.stringify(metadata))
    data.set('audio', new Blob([readFileSync('fixtures/audio/drums.wav')]), 'drums.wav')
    expect((await app.request('/api/v2/stems', { method: 'POST', body: data })).status).toBe(409)
    expect([...files.keys()]).toEqual(before)
    const [row] = await sql`select id,object_key,preview_object_key from catalog_stems where grant_signature=${seed.grantSignature}`
    const original = files.get(row!.object_key)!
    const preview = files.get(row!.preview_object_key)!
    const path = '/api/v2/stems/' + row!.id
    files.set(row!.preview_object_key, original)
    expect((await app.request(path + '/audio')).status).toBe(503)
    files.delete(row!.preview_object_key)
    await sql`update catalog_stems set preview_object_key=null, preview_sha256=null where id=${row!.id}`
    const restored = await app.request(path + '/preview')
    expect(restored.status).toBe(200)
    expect(Buffer.from(await restored.arrayBuffer()).equals(preview)).toBe(true)
    expect(files.get(row!.object_key)).toBe(original)
  } finally { await db.close() }
}, 30000)
