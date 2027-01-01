import { subject,signDecision } from '../../packages/ui/src/receipt'
import { arrangementSidecar, orderDigest, renderArrangement, verifiedDelivery, verifyDecision } from '@stemproof/generated/stemproof.js'
import { createPrivateKey,createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { test, expect, vi } from 'vitest'
import { Keypair } from '@stemproof/stellar'
import { dashboardCatalog } from '../setup/dashboard'
import { generateStereoWav } from '../setup/audio-fixtures'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { pruneReviews } from '../../apps/workspace-service/src/reviews'
import * as authNonce from '../../apps/workspace-service/src/authNonce'

test('review capabilities isolate versions, decisions, delivery and retention', async () => {
  const { app, sql, files, db, storage } = await dashboardCatalog()
  const base = '/api/v2/reviews'
  const post = (path: string, data: unknown) => app.request(path, {
    method: 'POST', body: data instanceof FormData ? data : JSON.stringify(data),
  })
  const owner = Keypair.random()
  async function auth(action: string, pair = owner, resourceId = pair.publicKey()) {
    const wallet = pair.publicKey()
    const { nonceId, challengeText } = await (await post('/api/v2/auth/nonce', { wallet, action, resourceId })).json()
    return { wallet, nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') }
  }
  const wav = Buffer.from(generateStereoWav(5, 48000))
  async function form(deliverableAllowed = false) {
    const body = new FormData()
    body.set('metadata', JSON.stringify({
      ...await auth('create_review'), projectTitle: 'Cut', campaignLabel: 'Spring',
      expiresInHours: 1, previewAllowed:true, deliverableAllowed, versions: [{
        versionNumber: 1, label: 'First', notes: '', recipeHex: '01000003a980' + '00'.repeat(51), durationSeconds: 5,
      }],
    }))
    body.set('v0', new Blob([wav]), 'preview.wav')
    return body
  }
  try {
    expect((await post(base, await form(true))).ok).toBe(false)
    // Both multitrack recipe encodings accept recuts only through licensed delivery.
    // An unrelated sidecar must still fail after the metadata and preview checks.
    for (const stride of [14, 22]) {
      const recipe = Buffer.alloc(10 + 7 + stride)
      recipe[0] = stride === 14 ? 2 : 3
      recipe[1] = 1
      recipe.writeUInt32BE(5 * 48000, 2)
      recipe[6] = recipe[7] = recipe[9] = 1
      recipe.writeUInt32BE(65536, 10)
      recipe.writeUInt32BE(5 * 48000, 23)
      if (stride === 22) recipe.writeUInt32BE(48000, 35)
      for (const licensed of [false, true]) {
        const cut = await form(licensed)
        const input = JSON.parse(String(cut.get('metadata')))
        input.versions[0].recipeHex = recipe.toString('hex')
        if (licensed) {
          input.multitrack = true
          input.deliveryIndex = 0
          cut.set('deliverable', new Blob([readFileSync('fixtures/masters/a.stpf')]), 'other.stpf')
        }
        cut.set('metadata', JSON.stringify(input))
        const response = await post(base, cut)
        expect(response.status).toBe(licensed ? 403 : 400)
        if (licensed) expect(await response.json()).toEqual({ error: 'Invalid licensed delivery' })
      }
    }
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
    expect((await app.request(path + '/evidence')).status).toBe(403)
    for (const url of [path + '/comments', path + '/comments/' + versionId + '/state', path + '/decision']) {
      expect((await app.request(url, { method: 'POST', body: 'not json' })).status).toBe(400)
    }
    expect((await app.request(base + '/' + id + '/revoke', { method: 'POST', body: 'not json' })).ok).toBe(false)
    const note = { versionId, timestampMs: 4000, authorName: 'Editor', body: 'Lower bass' }
    for (const invalid of [{ versionId: id }, { timestampMs: 5001 }, { body: 'a\0b' }])
      expect((await post(path + '/comments', { ...note, ...invalid })).status).toBe(400)
    expect((await post(path + '/comments', note)).status).toBe(201)
    const keyBytes=Buffer.from('302e020100300506032b657004220420'+process.env.REVIEW_SIGNING_SEED,'hex')
    const pub=createPublicKey(createPrivateKey({format:'der',type:'pkcs8',key:keyBytes})).export({format:'der',type:'spki'}).subarray(-32).toString('hex')
    const keys=Buffer.from(JSON.stringify([pub]))
    for (const decision of ['changes_requested', 'approved'] as const) {
      const signed=await signDecision({...subject(info,info.versions[0]),decision,authorName:'Editor',note:'Décision'})
      const send=()=>post(path+'/decision',signed)
      const saved=await (await send()).json()
      expect(saved.event).toEqual(signed.event)
      expect(await (await send()).json()).toEqual(saved)
      expect((await post(path+'/decision',{...signed,event:{...signed.event,note:'altered'}})).status).toBe(400)
      const bytes=Buffer.from(JSON.stringify(saved))
      expect(JSON.parse(verifyDecision(bytes,keys,wav)).overall).toBe('pass')
      expect(JSON.parse(verifyDecision(bytes,Buffer.from('[]'),undefined))).toMatchObject({service:'unknown',audio:'unknown'})
      expect(JSON.parse(verifyDecision(bytes,keys,Buffer.from('wrong'))).audio).toBe('fail')
      expect(JSON.parse(verifyDecision(Buffer.from(JSON.stringify(saved).replace('Décision','changed')),keys,wav)).browser).toBe('fail')
      expect((await app.request(path+'/previews/'+signed.event.requestId)).status).toBe(decision==='approved'?200:403)
    }
    expect((await post(base + '/list', { wallet: owner.publicKey() })).status).toBe(403)
    const list = await post(base + '/list', await auth('list_reviews'))
    const reviews = await list.json()
    const page = await post(base + '/list', {
      ...await auth('list_reviews'), limit: 1, offset: 0,
    })
    expect(page.status).toBe(200)
    expect(page.headers.get('X-Total-Count')).toBe(String(reviews.length))
    expect(await page.json()).toEqual(reviews.slice(0, 1))
    expect(reviews[0]).toMatchObject({ commentCount: 1, comments: [note], status: 'approved' })
    expect(reviews[0].decisions).toMatchObject([{status:'changes_requested',versionId},{status:'approved',versionId}])
    const accepted=reviews[0].decisions[1].receipt
    const savedSeed=process.env.REVIEW_SIGNING_SEED
    const change=await signDecision({...subject(info,info.versions[0]),decision:'changes_requested',authorName:'Editor',note:'Again'})
    try{
      delete process.env.REVIEW_SIGNING_SEED
      expect((await post(path+'/decision',change)).ok).toBe(false)
      expect((await (await app.request(path)).json()).status).toBe('approved')
    }finally{process.env.REVIEW_SIGNING_SEED=savedSeed!}
    const changed=Buffer.from(JSON.stringify({...accepted,decisionId:crypto.randomUUID()}))
    expect(JSON.parse(verifyDecision(changed,keys,wav))).toMatchObject({browser:'pass',service:'fail'})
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
    const otherReview=await (await app.request(base+'/'+expired.token)).json()
    const other = otherReview.versions[0].id
    expect(otherReview.versions[0].previewHash).toBe(info.versions[0].previewHash)
    expect((await post(base+'/'+expired.token+'/decision',change)).status).toBe(400)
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
    expect(JSON.parse(verifyDecision(Buffer.from(JSON.stringify(accepted)),Buffer.from(JSON.stringify(['00'.repeat(32),pub])),wav)).overall).toBe('pass')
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
    const { nonceId, challengeText } = await response.json()
    return { wallet, nonceId, signature: Buffer.from(owner.signMessage(Buffer.from(challengeText))).toString('hex') }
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
        { versionNumber: 2, label: 'Final', notes: '', recipeHex: '01000002ee00' + '00'.repeat(51), durationSeconds: 4 },
      ],
    }))
    body.set('v0', new Blob([wav7]), 'preview.wav')
    body.set('v1', new Blob([wav2]), 'preview.wav')
    const created = await app.request(base, { method: 'POST', body })
    expect(created.status).toBe(201)
    const { token } = await created.json()
    const info = await (await app.request(base + '/' + token)).json()
    expect(info.versions.map((v: { versionNumber: number; label: string }) => [v.versionNumber, v.label]))
      .toEqual([[2, 'Final'], [7, 'Final']])
    const audio = await app.request(base + '/' + token + '/versions/' + info.versions[0].id + '/audio')
    expect(Buffer.from(await audio.arrayBuffer()).equals(wav2)).toBe(true)
  } finally { await db.close() }
}, 30000)

test('licensed review creation verifies in memory without storage readback and rolls back upload failures', async () => {
  const { app, sql, files, db, storage } = await dashboardCatalog()
  const base = '/api/v2/reviews'
  const post = (path: string, data: unknown) => app.request(path, {
    method: 'POST', body: data instanceof FormData ? data : JSON.stringify(data),
  })
  const owner = Keypair.random()
  async function auth(action: string, pair = owner) {
    const wallet = pair.publicKey()
    const { nonceId, challengeText } = await (await post('/api/v2/auth/nonce', { wallet, action, resourceId: wallet })).json()
    return { wallet, nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') }
  }
  try {
    const read = (file: string) => readFileSync('fixtures/receipts/arrangement/' + file)
    const manifest = JSON.parse(read('manifest.json').toString())
    const catalogRows: { audio: string }[] = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))
    const sources = await Promise.all(
      catalogRows.map(({ audio }) =>
        importRecording(new File([new Uint8Array(readFileSync('fixtures/' + audio))], audio)),
      ),
    )
    const { packed } = pack({ sources, tracks: [], clips: [] })
    const recipe = Buffer.from(manifest.edition.recipe, 'hex')
    const wav = Buffer.from(renderArrangement(recipe, packed))
    const backup = Buffer.from(arrangementSidecar(read('manifest.json'), packed, read('proof.json')))
    const validators = readFileSync('fixtures/trust/validators.toml')
    const brief = read('brief.json')
    const policy = read('policy.json')
    const { orderId, orderDigest: digest, txHash, payer, ledger } = JSON.parse(
      verifiedDelivery(wav, backup, brief, policy, validators),
    )
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${orderId},${payer},${digest},${txHash},${ledger},'{}',
      ${manifest.purchase.items.reduce((sum: number, item: { price: string }) => sum + Number(item.price), 0)},'Spring')`

    const getSpy = vi.spyOn(storage, 'get')
    const putSpy = vi.spyOn(storage, 'put')
    const authSpy = vi.spyOn(authNonce, 'consumeVerifiedNonce')
    async function licensedForm(briefText = brief.toString(), withMeta = true, wallet = payer) {
      const nonce = wallet === payer
        ? { wallet: payer, nonceId: crypto.randomUUID(), signature: '00'.repeat(64) }
        : await auth('create_review')
      const body = new FormData()
      body.set('metadata', JSON.stringify({
        ...nonce,
        projectTitle: 'Licensed master',
        campaignLabel: 'Spring',
        expiresInHours: 24,
        previewAllowed: true,
        multitrack: true,
        deliverableAllowed: true,
        ...(withMeta && {
          orderId,
          orderDigest: digest,
          txHash,
          briefJson: briefText,
          reviewKitJson: JSON.stringify({ policy: policy.toString(), validators: validators.toString() }),
        }),
        deliveryIndex: 0,
        versions: [{
          versionNumber: 1,
          label: 'Master',
          notes: '',
          recipeHex: recipe.toString('hex'),
          durationSeconds: recipe.readUInt32BE(2) / 48000,
        }],
      }))
      body.set('v0', new Blob([wav]), 'preview.wav')
      body.set('deliverable', new Blob([backup]), 'licensed.stpf')
      return body
    }

    try {
      authSpy.mockResolvedValueOnce(true)
      const created = await post(base, await licensedForm())
      expect(created.status).toBe(201)
      const { id, token } = await created.json()
      expect(getSpy).not.toHaveBeenCalled()
      expect(putSpy).toHaveBeenCalledTimes(2)
      expect(Buffer.from(files.get('reviews/' + id + '/0.wav')!).equals(wav)).toBe(true)
      expect(Buffer.from(files.get('reviews/' + id + '/licensed.stpf')!).equals(backup)).toBe(true)
      expect(await sql`select id from review_uploads`).toHaveLength(0)
      const details = await (await app.request(base + '/' + token)).json()
      expect(details).toMatchObject({ deliverableAllowed: true, multitrack: true, txHash })

      putSpy.mockClear()
      const missingMeta = await post(base, await licensedForm(brief.toString(), false, owner.publicKey()))
      expect(missingMeta.status).toBe(403)
      expect(putSpy.mock.calls.some(([key]) => String(key).endsWith('/licensed.stpf'))).toBe(false)
      expect(await sql`select id from review_uploads`).toHaveLength(0)

      putSpy.mockClear()
      authSpy.mockResolvedValueOnce(true)
      putSpy.mockImplementationOnce(async () => { throw new Error('R2 write failed') })
      const failedUpload = await post(base, await licensedForm())
      expect(failedUpload.status).toBe(503)
      expect(await sql`select id from review_uploads`).toHaveLength(0)
      expect([...files.keys()].filter((k) => k.startsWith('reviews/') && !k.startsWith('reviews/' + id + '/'))).toHaveLength(0)

      putSpy.mockClear()
      authSpy.mockResolvedValueOnce(true)
      const wrongBrief = await post(base, await licensedForm(readFileSync('fixtures/briefs/b.json', 'utf8')))
      expect(wrongBrief.status).toBe(403)
      expect(await sql`select id from review_uploads`).toHaveLength(0)
      expect([...files.keys()].filter((k) => k.startsWith('reviews/') && !k.startsWith('reviews/' + id + '/'))).toHaveLength(0)
    } finally {
      authSpy.mockRestore()
    }
  } finally { await db.close() }
}, 30000)

test('staged parallel review uploads support single-PUT, multipart, validation, abort and prune cleanup', async () => {
  const { app, sql, files, db, storage } = await dashboardCatalog()
  const base = '/api/v2/reviews/uploads'
  const multiparts = new Map<string, { key: string; parts: Map<number, Buffer>; aborted: boolean }>()
  let mpSeq = 0
  storage.createMultipart = async (key) => {
    const uploadId = 'mp-' + ++mpSeq
    multiparts.set(uploadId, { key, parts: new Map(), aborted: false })
    return uploadId
  }
  storage.uploadPart = async (key, uploadId, partNumber, body) => {
    const mp = multiparts.get(uploadId)
    if (!mp || mp.key !== key || mp.aborted) throw Error('Missing upload')
    mp.parts.set(partNumber, Buffer.from(body))
    return 'etag-' + partNumber
  }
  storage.completeMultipart = async (key, uploadId, parts) => {
    const mp = multiparts.get(uploadId)
    if (!mp || mp.key !== key || mp.aborted) throw Error('Missing upload')
    const combined = Buffer.concat(parts.sort((a, b) => a.partNumber - b.partNumber).map((p) => mp.parts.get(p.partNumber)!))
    files.set(key, combined)
    multiparts.delete(uploadId)
  }
  storage.abortMultipart = async (key, uploadId) => {
    const mp = multiparts.get(uploadId)
    if (mp && mp.key === key) {
      mp.aborted = true
      multiparts.delete(uploadId)
    }
  }

  const owner = Keypair.random()
  async function auth(action: string, pair = owner) {
    const wallet = pair.publicKey()
    const res = await app.request('/api/v2/auth/nonce', {
      method: 'POST',
      body: JSON.stringify({ wallet, action, resourceId: wallet }),
    })
    const { nonceId, challengeText } = await res.json()
    return { wallet, nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') }
  }

  try {
    const read = (file: string) => readFileSync('fixtures/receipts/arrangement/' + file)
    const manifest = JSON.parse(read('manifest.json').toString())
    const catalogRows: { audio: string }[] = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))
    const sources = await Promise.all(
      catalogRows.map(({ audio }) =>
        importRecording(new File([new Uint8Array(readFileSync('fixtures/' + audio))], audio)),
      ),
    )
    const { packed } = pack({ sources, tracks: [], clips: [] })
    const recipe = Buffer.from(manifest.edition.recipe, 'hex')
    const wav = Buffer.from(renderArrangement(recipe, packed))
    const backup = Buffer.from(arrangementSidecar(read('manifest.json'), packed, read('proof.json')))
    const validators = readFileSync('fixtures/trust/validators.toml')
    const brief = read('brief.json')
    const policy = read('policy.json')
    const { orderId, orderDigest: digest, txHash, payer, ledger } = JSON.parse(
      verifiedDelivery(wav, backup, brief, policy, validators),
    )
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${orderId},${payer},${digest},${txHash},${ledger},'{}',
      ${manifest.purchase.items.reduce((sum: number, item: { price: string }) => sum + Number(item.price), 0)},'Spring')`

    const authSpy = vi.spyOn(authNonce, 'consumeVerifiedNonce')
    try {
      // 1. Single-PUT parallel upload for licensed multitrack
      authSpy.mockResolvedValueOnce(true)
      const initRes = await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: payer,
          nonceId: crypto.randomUUID(),
          signature: '00'.repeat(64),
          projectTitle: 'Staged licensed',
          campaignLabel: 'Spring',
          expiresInHours: 24,
          previewAllowed: true,
          multitrack: true,
          deliverableAllowed: true,
          orderId,
          orderDigest: digest,
          txHash,
          briefJson: brief.toString(),
          reviewKitJson: JSON.stringify({ policy: policy.toString(), validators: validators.toString() }),
          deliveryIndex: 0,
          versions: [{
            versionNumber: 1,
            label: 'Master',
            notes: '',
            recipeHex: recipe.toString('hex'),
            durationSeconds: recipe.readUInt32BE(2) / 48000,
          }],
        }),
      })
      expect(initRes.status).toBe(201)
      const session = await initRes.json()
      expect(session.multipart).toBe(true)
      const headers = { Authorization: 'Bearer ' + session.uploadToken, 'Content-Type': 'application/octet-stream' }

      // Wrong bearer token and incomplete commit rejected
      expect((await app.request(`${base}/${session.uploadId}/files/v0`, {
        method: 'PUT', headers: { Authorization: 'Bearer ' + 'a'.repeat(43) }, body: wav,
      })).status).toBe(403)
      expect((await app.request(`${base}/${session.uploadId}/commit`, {
        method: 'POST', headers: { Authorization: headers.Authorization },
      })).status).toBe(400)

      // Parallel single-PUT uploads of v0 and deliverable
      const [putV0, putDel] = await Promise.all([
        app.request(`${base}/${session.uploadId}/files/v0`, { method: 'PUT', headers, body: wav }),
        app.request(`${base}/${session.uploadId}/files/deliverable`, { method: 'PUT', headers, body: backup }),
      ])
      expect(putV0.status).toBe(200)
      expect(putDel.status).toBe(200)
      // Duplicate slot rejected
      expect((await app.request(`${base}/${session.uploadId}/files/v0`, {
        method: 'PUT', headers, body: wav,
      })).status).toBe(409)

      const committed = await app.request(`${base}/${session.uploadId}/commit`, {
        method: 'POST', headers: { Authorization: headers.Authorization },
      })
      expect(committed.status).toBe(201)
      const { id, token } = await committed.json()
      expect(id).toBe(session.uploadId)
      expect(await sql`select id from review_uploads`).toHaveLength(0)
      const details = await (await app.request('/api/v2/reviews/' + token)).json()
      expect(details).toMatchObject({ deliverableAllowed: true, multitrack: true, txHash })

      // 2. Reject missing order at init time before uploading bytes
      const missingOrder = await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...await auth('create_review'),
          projectTitle: 'No order',
          campaignLabel: 'Spring',
          expiresInHours: 1,
          deliverableAllowed: true,
          versions: [{
            versionNumber: 1, label: 'V1', notes: '', recipeHex: '01000003a980' + '00'.repeat(51), durationSeconds: 5,
          }],
        }),
      })
      expect(missingOrder.status).toBe(403)
      expect(await sql`select id from review_uploads`).toHaveLength(0)

      // 3. Multipart preview upload (>= 5 MiB part 1 + tail part 2) and commit
      const mpDur = 30
      const mpFrames = mpDur * 48000
      const mpWav = Buffer.from(generateStereoWav(mpDur, 48000))
      const mpRecipe = Buffer.alloc(57)
      mpRecipe[0] = 1
      mpRecipe.writeUInt32BE(mpFrames, 2)
      const initMp = await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...await auth('create_review'),
          projectTitle: 'Multipart preview',
          campaignLabel: 'Spring',
          expiresInHours: 1,
          deliverableAllowed: false,
          versions: [{
            versionNumber: 1, label: 'Long', notes: '', recipeHex: mpRecipe.toString('hex'), durationSeconds: mpDur,
          }],
        }),
      })
      expect(initMp.status).toBe(201)
      const mpSession = await initMp.json()
      const mpAuth = { Authorization: 'Bearer ' + mpSession.uploadToken }
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/multipart`, {
        method: 'POST', headers: mpAuth,
      })).status).toBe(201)
      const part1 = mpWav.subarray(0, 5 * 1024 * 1024)
      const part2 = mpWav.subarray(5 * 1024 * 1024)
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/parts/1`, {
        method: 'PUT', headers: { ...mpAuth, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(64),
      })).status).toBe(400)
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/parts/1`, {
        method: 'PUT', headers: { ...mpAuth, 'Content-Type': 'application/octet-stream' }, body: part1,
      })).status).toBe(200)
      // Gap in parts rejected on complete
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/complete`, {
        method: 'POST', headers: mpAuth,
      })).status).toBe(400)
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/parts/2`, {
        method: 'PUT', headers: { ...mpAuth, 'Content-Type': 'application/octet-stream' }, body: part2,
      })).status).toBe(200)
      expect((await app.request(`${base}/${mpSession.uploadId}/files/v0/complete`, {
        method: 'POST', headers: mpAuth,
      })).status).toBe(200)
      const mpCommit = await app.request(`${base}/${mpSession.uploadId}/commit`, {
        method: 'POST', headers: mpAuth,
      })
      expect(mpCommit.status).toBe(201)
      const mpBody = await mpCommit.json()
      const mpDetails = await (await app.request('/api/v2/reviews/' + mpBody.token)).json()
      expect(mpDetails.versions[0].previewHash).toBe(createHash('sha256').update(mpWav).digest('hex'))

      // 4. Prune aborts active multipart uploads and removes staging rows
      const initPrune = await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...await auth('create_review'),
          projectTitle: 'Abandoned multipart',
          campaignLabel: '',
          expiresInHours: 1,
          deliverableAllowed: false,
          versions: [{
            versionNumber: 1, label: 'Long', notes: '', recipeHex: mpRecipe.toString('hex'), durationSeconds: mpDur,
          }],
        }),
      })
      const pruneSession = await initPrune.json()
      const pruneAuth = { Authorization: 'Bearer ' + pruneSession.uploadToken }
      expect((await app.request(`${base}/${pruneSession.uploadId}/files/v0/multipart`, {
        method: 'POST', headers: pruneAuth,
      })).status).toBe(201)
      expect(multiparts.size).toBe(1)
      await sql`update review_uploads set expires_at=now() where id=${pruneSession.uploadId}`
      await pruneReviews(sql, storage)
      expect(multiparts.size).toBe(0)
      expect(await sql`select id from review_uploads`).toHaveLength(0)

      // 5. Explicit DELETE aborts active multipart upload immediately
      const initDel = await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...await auth('create_review'),
          projectTitle: 'Canceled multipart',
          campaignLabel: '',
          expiresInHours: 1,
          deliverableAllowed: false,
          versions: [{
            versionNumber: 1, label: 'Long', notes: '', recipeHex: mpRecipe.toString('hex'), durationSeconds: mpDur,
          }],
        }),
      })
      const delSession = await initDel.json()
      const delAuth = { Authorization: 'Bearer ' + delSession.uploadToken }
      expect((await app.request(`${base}/${delSession.uploadId}/files/v0/multipart`, {
        method: 'POST', headers: delAuth,
      })).status).toBe(201)
      expect(multiparts.size).toBe(1)
      expect((await app.request(`${base}/${delSession.uploadId}`, { method: 'DELETE', headers: delAuth })).status).toBe(204)
      expect(multiparts.size).toBe(0)
      expect(await sql`select id from review_uploads`).toHaveLength(0)

      // 6. Body size limits on init (2 MiB) and control (4 KiB) routes
      expect((await app.request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...await auth('create_review'), projectTitle: 'x'.repeat(2 * 1024 * 1024 + 64) }),
      })).status).toBe(413)

      const makeSession = async () => {
        const res = await app.request(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...await auth('create_review'),
            projectTitle: 'Edge cases',
            campaignLabel: '',
            expiresInHours: 1,
            deliverableAllowed: false,
            versions: [{
              versionNumber: 1, label: 'Long', notes: '', recipeHex: mpRecipe.toString('hex'), durationSeconds: mpDur,
            }],
          }),
        })
        expect(res.status).toBe(201)
        const s = await res.json()
        return { id: s.uploadId as string, headers: { Authorization: 'Bearer ' + s.uploadToken } }
      }

      const oversizedCtrl = await makeSession()
      expect((await app.request(`${base}/${oversizedCtrl.id}/commit`, {
        method: 'POST',
        headers: { ...oversizedCtrl.headers, 'Content-Type': 'application/json' },
        body: 'a'.repeat(4097),
      })).status).toBe(413)
      await app.request(`${base}/${oversizedCtrl.id}`, { method: 'DELETE', headers: oversizedCtrl.headers })

      // 7. Streaming multipart part exceeding 8 MiB is rejected with 413 and cancels reader
      const overPart = await makeSession()
      expect((await app.request(`${base}/${overPart.id}/files/v0/multipart`, {
        method: 'POST', headers: overPart.headers,
      })).status).toBe(201)
      let readerCanceled = false
      const oversizedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1))
        },
        cancel() {
          readerCanceled = true
        },
      })
      const overPartRes = await app.request(`${base}/${overPart.id}/files/v0/parts/1`, {
        method: 'PUT',
        headers: { ...overPart.headers, 'Content-Type': 'application/octet-stream' },
        body: oversizedStream,
        duplex: 'half',
      } as RequestInit)
      expect(overPartRes.status).toBe(413)
      expect(readerCanceled).toBe(true)
      await app.request(`${base}/${overPart.id}`, { method: 'DELETE', headers: overPart.headers })

      // 8. Expiry races and cleanup failures across single PUT, multipart init/complete, and commit
      const origPut = storage.put.bind(storage)
      const origRemove = storage.remove.bind(storage)
      const origCreateMp = storage.createMultipart!
      const origAbortMp = storage.abortMultipart!
      const origCompleteMp = storage.completeMultipart!
      const origGet = storage.get.bind(storage)

      const racePut = await makeSession()
      storage.put = async () => {
        await sql`update review_uploads set expires_at=now() where id=${racePut.id}`
      }
      storage.remove = async () => { throw Error('remove down') }
      expect((await app.request(`${base}/${racePut.id}/files/v0`, {
        method: 'PUT', headers: { ...racePut.headers, 'Content-Type': 'application/octet-stream' }, body: mpWav,
      })).status).toBe(410)
      storage.put = async () => { throw Error('put boom') }
      const errPut = await makeSession()
      expect((await app.request(`${base}/${errPut.id}/files/v0`, {
        method: 'PUT', headers: { ...errPut.headers, 'Content-Type': 'application/octet-stream' }, body: mpWav,
      })).status).toBe(503)
      storage.put = origPut
      storage.remove = origRemove
      // Swallow catch-branch error on SQL cleanup failure inside PUT catch
      const sqlRejectProxy = new Proxy(sql, {
        apply(target, thisArg, argArray) {
          const text = Array.isArray(argArray[0]) ? argArray[0].join('?') : ''
          if (text.includes("coalesce(staged_files, '{}'::jsonb) -")) {
            return Promise.reject(Error('cleanup sql down'))
          }
          return Reflect.apply(target, thisArg, argArray)
        },
      })
      const { reviewStaging } = await import('../../apps/workspace-service/src/reviewStaging.ts')
      const proxyApp = reviewStaging(sqlRejectProxy as typeof sql, {
        ...storage,
        put: async () => { throw Error('put boom 2') },
        remove: async () => { throw Error('remove boom 2') },
        createMultipart: async () => { throw Error('create mp boom') },
        abortMultipart: async () => { throw Error('abort boom') },
        completeMultipart: async () => { throw Error('complete boom') },
      }, { network: 'testnet', profile: 'test', checkout: 'C' } as never)

      const errPutSql = await makeSession()
      expect((await proxyApp.request(`/${errPutSql.id}/files/v0`, {
        method: 'PUT', headers: { ...errPutSql.headers, 'Content-Type': 'application/octet-stream' }, body: mpWav,
      })).status).toBe(500)

      // Multipart init expiry race with abort failure
      const raceInitMp = await makeSession()
      storage.createMultipart = async (key) => {
        const id = await origCreateMp(key)
        await sql`update review_uploads set expires_at=now() where id=${raceInitMp.id}`
        return id
      }
      storage.abortMultipart = async () => { throw Error('abort down') }
      expect((await app.request(`${base}/${raceInitMp.id}/files/v0/multipart`, {
        method: 'POST', headers: raceInitMp.headers,
      })).status).toBe(410)

      // Multipart init failure with abort + SQL cleanup failure
      const errInitMp = await makeSession()
      const initFailProxy = new Proxy(sql, {
        apply(target, thisArg, argArray) {
          const text = Array.isArray(argArray[0]) ? argArray[0].join('?') : ''
          if (text.includes("= 'initializing'")) {
            return Promise.reject(Error('init cleanup sql down'))
          }
          return Reflect.apply(target, thisArg, argArray)
        },
      })
      const initFailApp = reviewStaging(initFailProxy as typeof sql, {
        ...storage,
        createMultipart: async () => 'mp-fail',
        abortMultipart: async () => { throw Error('abort down 2') },
      }, { network: 'testnet', profile: 'test', checkout: 'C' } as never)
      expect((await initFailApp.request(`/${errInitMp.id}/files/v0/multipart`, {
        method: 'POST', headers: errInitMp.headers,
      })).status).toBe(500)
      storage.createMultipart = origCreateMp
      storage.abortMultipart = origAbortMp

      // Multipart complete failure with SQL revert failure + expiry race with remove failure
      const raceComp = await makeSession()
      expect((await app.request(`${base}/${raceComp.id}/files/v0/multipart`, {
        method: 'POST', headers: raceComp.headers,
      })).status).toBe(201)
      expect((await app.request(`${base}/${raceComp.id}/files/v0/parts/1`, {
        method: 'PUT', headers: { ...raceComp.headers, 'Content-Type': 'application/octet-stream' }, body: part1,
      })).status).toBe(200)
      expect((await app.request(`${base}/${raceComp.id}/files/v0/parts/2`, {
        method: 'PUT', headers: { ...raceComp.headers, 'Content-Type': 'application/octet-stream' }, body: part2,
      })).status).toBe(200)
      const compFailProxy = new Proxy(sql, {
        apply(target, thisArg, argArray) {
          const text = Array.isArray(argArray[0]) ? argArray[0].join('?') : ''
          if (text.includes("'\"uploading\"'")) {
            return Promise.reject(Error('revert sql down'))
          }
          return Reflect.apply(target, thisArg, argArray)
        },
      })
      const compFailApp = reviewStaging(compFailProxy as typeof sql, {
        ...storage,
        completeMultipart: async () => { throw Error('complete boom') },
      }, { network: 'testnet', profile: 'test', checkout: 'C' } as never)
      expect((await compFailApp.request(`/${raceComp.id}/files/v0/complete`, {
        method: 'POST', headers: raceComp.headers,
      })).status).toBe(500)

      const raceComp2 = await makeSession()
      expect((await app.request(`${base}/${raceComp2.id}/files/v0/multipart`, {
        method: 'POST', headers: raceComp2.headers,
      })).status).toBe(201)
      expect((await app.request(`${base}/${raceComp2.id}/files/v0/parts/1`, {
        method: 'PUT', headers: { ...raceComp2.headers, 'Content-Type': 'application/octet-stream' }, body: part1,
      })).status).toBe(200)
      expect((await app.request(`${base}/${raceComp2.id}/files/v0/parts/2`, {
        method: 'PUT', headers: { ...raceComp2.headers, 'Content-Type': 'application/octet-stream' }, body: part2,
      })).status).toBe(200)
      storage.completeMultipart = async (key, uploadId, parts) => {
        await origCompleteMp(key, uploadId, parts)
        await sql`update review_uploads set expires_at=now() where id=${raceComp2.id}`
      }
      storage.remove = async () => { throw Error('remove down 3') }
      expect((await app.request(`${base}/${raceComp2.id}/files/v0/complete`, {
        method: 'POST', headers: raceComp2.headers,
      })).status).toBe(410)
      storage.completeMultipart = origCompleteMp
      storage.remove = origRemove

      // Commit failure with discardUpload throwing
      const failCommit = await makeSession()
      expect((await app.request(`${base}/${failCommit.id}/files/v0/multipart`, {
        method: 'POST', headers: failCommit.headers,
      })).status).toBe(201)
      expect((await app.request(`${base}/${failCommit.id}/files/v0/parts/1`, {
        method: 'PUT', headers: { ...failCommit.headers, 'Content-Type': 'application/octet-stream' }, body: part1,
      })).status).toBe(200)
      expect((await app.request(`${base}/${failCommit.id}/files/v0/parts/2`, {
        method: 'PUT', headers: { ...failCommit.headers, 'Content-Type': 'application/octet-stream' }, body: part2,
      })).status).toBe(200)
      expect((await app.request(`${base}/${failCommit.id}/files/v0/complete`, {
        method: 'POST', headers: failCommit.headers,
      })).status).toBe(200)
      const failCommitProxy = new Proxy(sql, {
        apply(target, thisArg, argArray) {
          const text = Array.isArray(argArray[0]) ? argArray[0].join('?') : ''
          if (text.includes('update review_uploads set expires_at=now()')) {
            return Promise.reject(Error('discard sql down'))
          }
          return Reflect.apply(target, thisArg, argArray)
        },
      })
      const failCommitApp = reviewStaging(failCommitProxy as typeof sql, {
        ...storage,
        get: async () => { throw Error('get boom') },
      }, { network: 'testnet', profile: 'test', checkout: 'C' } as never)
      expect((await failCommitApp.request(`/${failCommit.id}/commit`, {
        method: 'POST', headers: failCommit.headers,
      })).status).toBe(500)
      storage.get = origGet
    } finally {
      authSpy.mockRestore()
    }
  } finally { await db.close() }
}, 30000)
