import { readFileSync } from 'node:fs'
import { orderDigest } from '@stemproof/generated/stemproof.js'
import { createHash } from 'node:crypto'
import { test, expect } from 'vitest'
import { Keypair } from '@stemproof/stellar'
import { dashboardCatalog } from '../setup/dashboard'
import { generateStereoWav } from '../setup/audio-fixtures'
import { pruneReviews } from '../../apps/workspace-service/src/reviews'

test('review capabilities isolate versions, decisions, delivery and retention', async () => {
  const { app, sql, files, db, storage } = await dashboardCatalog()
  const base = '/api/v2/reviews'
  const post = (path: string, data: unknown) => app.request(path, {
    method: 'POST', body: data instanceof FormData ? data : JSON.stringify(data),
  })
  const owner = Keypair.random()
  async function auth(action: string, pair = owner, resourceId = pair.publicKey()) {
    const wallet = pair.publicKey()
    const { nonceId, message } = await (await post('/api/v2/auth/nonce', { wallet, action, resourceId })).json()
    return { wallet, nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(message))).toString('hex') }
  }
  const wav = Buffer.from(generateStereoWav(5, 48000))
  async function form(deliverableAllowed = false) {
    const body = new FormData()
    body.set('metadata', JSON.stringify({
      ...await auth('create_review'), projectTitle: 'Cut', campaignLabel: 'Spring',
      expiresInHours: 1, deliverableAllowed, versions: [{
        versionNumber: 1, label: 'First', notes: '', recipeHex: '01000003a980' + '00'.repeat(51), durationSeconds: 5,
      }],
    }))
    body.set('v0', new Blob([wav]), 'preview.wav')
    return body
  }
  try {
    expect((await post(base, await form(true))).ok).toBe(false)
    const unauthorized = await form(true)
    const { purchase, transactionHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
    const signed = readFileSync('fixtures/masters/a.wav')
    const digest = Buffer.from(orderDigest(Buffer.from(JSON.stringify(purchase)))).toString('hex')
    const { ledger } = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${purchase.orderId},${purchase.payer},${digest},${transactionHash},${ledger},'{}',
      ${purchase.items.reduce((sum: number, item: { price: string }) => sum + Number(item.price), 0)},'')`
    unauthorized.set('metadata', JSON.stringify({
      ...JSON.parse(String(unauthorized.get('metadata'))), orderId: purchase.orderId, txHash: transactionHash,
      orderDigest: digest, briefJson: readFileSync('fixtures/briefs/a.json', 'utf8'),
      reviewKitJson: JSON.stringify({
        policy: readFileSync('fixtures/trust/policy.json', 'utf8'),
        validators: readFileSync('fixtures/trust/validators.toml', 'utf8'),
      }),
    }))
    unauthorized.set('deliverable', new Blob([signed]), 'licensed.wav')
    expect((await post(base, unauthorized)).status).toBe(403)
    const broken = await form()
    broken.set('v0', new Blob([signed]), 'private.wav')
    expect((await post(base, broken)).status).toBe(400)
    const duplicateNumber = await form()
    const meta = JSON.parse(String(duplicateNumber.get('metadata')))
    meta.versions = [meta.versions[0], { ...meta.versions[0], label: 'Second' }]
    duplicateNumber.set('metadata', JSON.stringify(meta))
    expect((await post(base, duplicateNumber)).status).toBe(400)
    expect([...files.keys()].some(k => k.startsWith('reviews/'))).toBe(false)
    const oversized = await form()
    oversized.set('v0', new Blob([new Uint8Array(24 * 1024 ** 2 + 1)]), 'oversized.wav')
    expect((await post(base, oversized)).status).toBe(413)
    const duplicate = await form()
    duplicate.append('v0', new Blob([wav]), 'duplicate.wav')
    expect((await post(base, duplicate)).status).toBe(400)
    expect([...files.keys()].some(k => k.startsWith('reviews/'))).toBe(false)
    const abandoned = crypto.randomUUID()
    const orphan = 'reviews/' + abandoned + '/licensed.wav'
    files.set(orphan, signed)
    await sql`insert into review_uploads(id, preview_count, has_delivery, expires_at) values(${abandoned}, 1, true, now())`
    await pruneReviews(sql, storage)
    expect(files.has(orphan)).toBe(false)
    expect(await sql`select id from review_uploads`).toHaveLength(0)
    const data = await form()
    const created = await post(base, data)
    expect(created.status).toBe(201)
    const { id, token } = await created.json()
    expect(token).toMatch(/^[\w-]{43}$/)
    expect((await post(base, data)).status).toBe(403)
    const [row] = await sql`select * from review_links`
    expect(row!.token_digest).toBe(createHash('sha256').update(token).digest('hex'))
    expect(JSON.stringify(row)).not.toContain(token)
    const path = base + '/' + token
    expect((await app.request(base + '/' + 'a'.repeat(43))).status).toBe(404)
    const info = await (await app.request(path)).json()
    expect(JSON.stringify(info)).not.toContain(owner.publicKey())
    expect(info.versions[0].versionNumber).toBe(1)
    const versionId = info.versions[0].id
    const audio = path + '/versions/' + versionId + '/audio'
    const response = await app.request(audio)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(Buffer.from(await response.arrayBuffer()).equals(wav)).toBe(true)
    expect((await app.request(path + '/deliverable')).status).toBe(403)
    const key = 'reviews/' + id + '/0.wav'
    files.set(key, signed)
    expect((await app.request(audio)).status).toBe(503)
    files.set(key, wav)
    const note = { versionId, timestampMs: 4000, authorName: 'Editor', body: 'Lower bass' }
    for (const invalid of [{ versionId: id }, { timestampMs: 5001 }, { body: 'a\0b' }])
      expect((await post(path + '/comments', { ...note, ...invalid })).status).toBe(400)
    expect((await post(path + '/comments', note)).status).toBe(201)
    for (const decision of ['changes_requested', 'approved']) {
      const res = await post(path + '/decision', { versionId, decision, authorName: 'Editor' })
      expect(await res.json()).toMatchObject({ status: decision })
    }
    expect((await app.request(base + '?wallet=' + owner.publicKey())).status).toBe(403)
    const list = await app.request(base + '?' + new URLSearchParams(await auth('list_reviews')))
    const reviews = await list.json()
    expect(reviews[0]).toMatchObject({ commentCount: 1, comments: [note], status: 'approved' })
    expect(reviews[0].decisions).toMatchObject([{status:'changes_requested',versionId},{status:'approved',versionId}])
    const commentId=reviews[0].comments[0].id
    for(const resolved of [true,false]){
      const response=await post(path+'/comments/'+commentId+'/state',{resolved})
      expect(await response.json()).toMatchObject({id:commentId,resolved})
    }
    expect((await post(path+'/comments',{...note,replyTo:commentId,body:'Done'})).status).toBe(201)
    expect((await post(path+'/comments',{...note,replyTo:versionId})).status).toBe(400)
    expect(JSON.stringify(reviews)).not.toContain(token)
    const revoke = base + '/' + id + '/revoke'
    expect((await post(revoke, await auth('revoke_review', Keypair.random(), id))).ok).toBe(false)
    const expired = await (await post(base, await form())).json()
    const other = (await (await app.request(base + '/' + expired.token)).json()).versions[0].id
    expect((await app.request(path + '/versions/' + other + '/audio')).status).toBe(404)
    expect((await post(path + '/decision', { decision: 'approved', versionId: other, authorName: 'Editor' })).status).toBe(400)
    await sql`update review_links set expires_at=now() where id=${expired.id}`
    expect((await app.request(base + '/' + expired.token)).status).toBe(410)
    const [access] = await sql`select last_expired_access from review_links where id=${expired.id}`
    expect(access?.last_expired_access).toBeTruthy()
    await pruneReviews(sql, storage)
    expect((await app.request(audio)).ok).toBe(true)
    expect((await post(revoke, await auth('revoke_review', owner, id))).ok).toBe(true)
    for (const url of [path, audio, path + '/deliverable']) expect((await app.request(url)).status).toBe(410)
    for (const route of ['/comments', '/decision']) expect((await post(path + route, note)).status).toBe(410)
    await pruneReviews(sql, storage)
    expect([...files.keys()].some(k => k.startsWith('reviews/'))).toBe(false)
    expect((await app.request(path)).status).toBe(410)
  } finally { await db.close() }
}, 30000)

test('preserves original project version numbers when sharing selected versions', async () => {
  const { app, db } = await dashboardCatalog()
  const base = '/api/v2/reviews'
  const owner = Keypair.random()
  async function auth(action: string) {
    const wallet = owner.publicKey()
    const response = await app.request('/api/v2/auth/nonce', {
      method: 'POST', body: JSON.stringify({ wallet, action, resourceId: wallet }),
    })
    const { nonceId, message } = await response.json()
    return { wallet, nonceId, signature: Buffer.from(owner.signMessage(Buffer.from(message))).toString('hex') }
  }
  try {
    const wav7 = Buffer.from(generateStereoWav(5, 48000))
    const wav2 = Buffer.from(generateStereoWav(4, 48000))
    const body = new FormData()
    body.set('metadata', JSON.stringify({
      ...await auth('create_review'), projectTitle: 'Numbered', campaignLabel: 'Spring',
      expiresInHours: 1, deliverableAllowed: false,
      versions: [
        { versionNumber: 7, label: 'Final', notes: '', recipeHex: '01000003a980' + '00'.repeat(51), durationSeconds: 5 },
        { versionNumber: 2, label: 'Draft', notes: '', recipeHex: '01000002ee00' + '00'.repeat(51), durationSeconds: 4 },
      ],
    }))
    body.set('v0', new Blob([wav7]), 'preview.wav')
    body.set('v1', new Blob([wav2]), 'preview.wav')
    const created = await app.request(base, { method: 'POST', body })
    expect(created.status).toBe(201)
    const { token } = await created.json()
    const info = await (await app.request(base + '/' + token)).json()
    expect(info.versions.map((v: { versionNumber: number; label: string }) => [v.versionNumber, v.label]))
      .toEqual([[2, 'Draft'], [7, 'Final']])
    const audio = await app.request(base + '/' + token + '/versions/' + info.versions[0].id + '/audio')
    expect(Buffer.from(await audio.arrayBuffer()).equals(wav2)).toBe(true)
  } finally { await db.close() }
}, 30000)
