import { receiveReview, UploadError } from './reviewUpload.ts'
import { encodeFields, eventFields, receiptFields, type Receipt } from '../../../packages/ui/src/receipt.ts'
import { createPrivateKey, createPublicKey, sign, verify, randomBytes, randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { listeningWav } from '../../../generated/stemproof.js'
import type { Storage } from './catalog.ts'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import { licensed } from './reviewEvidence.ts'
import { auth, comment, decision, digest, metadata, type Metadata } from './reviewInput.ts'
import { details, hash, publishStagedReview, type StagedVersion, type VerifiedDelivery } from './reviewRepository.ts'
import { storeAndReadReviewFile, storeReviewFile } from './reviewStorage.ts'
export { publishStagedReview } from './reviewRepository.ts'
export { pruneReviews } from './reviewStorage.ts'

function hasLicenseMetadata(m: Metadata) {
  return Boolean(m.deliverableAllowed && m.orderId && m.orderDigest && m.txHash && m.briefJson && m.reviewKitJson)
}

function signingKey() {
  const seed = process.env.REVIEW_SIGNING_SEED
  if (!seed || !digest.safeParse(seed).success) return
  return createPrivateKey({
    format: 'der',
    type: 'pkcs8',
    key: Buffer.from('302e020100300506032b657004220420' + seed, 'hex'),
  })
}

export function reviews(sql: postgres.Sql, storage: Storage, scope: ChallengeScope) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.post('/', async (c) => {
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    const uploaded: string[] = []
    let staged = false
    const items: StagedVersion[] = []
    let m!: Metadata
    let deliveryHash: string | undefined
    let deliveryBytes: Buffer | undefined
    let masterBytes: Buffer | undefined
    let deliveryKey = 'reviews/' + id + '/licensed.wav'
    type OrderLookup = { ok: true; row: { ledger: number } | null } | { ok: false; error: unknown }
    let orderPromise: Promise<OrderLookup> | undefined
    let orderResult: OrderLookup | undefined
    const pendingUploads: Promise<void>[] = []
    let uploadFailure: { error: unknown } | undefined
    const trackUpload = (promise: Promise<void>) => {
      pendingUploads.push(
        promise.catch((error: unknown) => {
          uploadFailure ??= { error }
        }),
      )
    }
    try {
      await receiveReview(
        c.req.raw,
        async (json) => {
          let raw: unknown
          try {
            raw = JSON.parse(json)
          } catch {
            throw new UploadError('Invalid metadata')
          }
          m = metadata.parse(raw)
          if (m.multitrack) deliveryKey = 'reviews/' + id + '/licensed.stpf'
          const authorized = await sql.begin(async (tx) => {
            if (!(await consumeVerifiedNonce(tx, { ...auth.parse(m), action: 'create_review', resourceId: m.wallet }, scope)))
              return false
            await tx`insert into review_uploads(id,preview_count,has_delivery)
              values(${id},${m.versions.length},${m.deliverableAllowed})`
            return true
          })
          if (!authorized) throw new UploadError('Unauthorized', 403)
          staged = true
          if (hasLicenseMetadata(m)) {
            orderPromise = sql<{ ledger: number }[]>`select ledger from license_orders where payer_wallet=${m.wallet}
              and order_id=${m.orderId!} and order_digest=${m.orderDigest!} and tx_hash=${m.txHash!}`
              .then(
                (rows) => (orderResult = { ok: true, row: rows[0] ?? null }),
                (error: unknown) => (orderResult = { ok: false, error }),
              )
          }
        },
        async (name, file) => {
          const i = items.length
          const version = m.versions[i]
          const isDelivery = name === 'deliverable'
          if (isDelivery ? !m.deliverableAllowed || version || deliveryHash : !version || name !== 'v' + i)
            throw new UploadError('Unexpected review file')
          const key = isDelivery ? deliveryKey : 'reviews/' + id + '/' + i + '.wav'
          if (isDelivery) {
            const shouldUpload = hasLicenseMetadata(m) && !(orderResult?.ok && orderResult.row === null)
            if (shouldUpload) uploaded.push(key)
            const stored = await storeAndReadReviewFile(storage, key, file, m.multitrack, undefined, shouldUpload)
            deliveryHash = stored.checksum
            deliveryBytes = stored.bytes
          } else if (m.multitrack && m.deliverableAllowed) {
            const stored = await storeAndReadReviewFile(storage, key, file, m.multitrack, version, false)
            masterBytes = stored.bytes
            items.push({ ...version!, id: randomUUID(), key, checksum: stored.checksum })
            uploaded.push(key)
            trackUpload(storage.put(key, stored.bytes))
          } else {
            uploaded.push(key)
            const digest = await storeReviewFile(storage, key, file, m.multitrack, version)
            items.push({ ...version!, id: randomUUID(), key, checksum: digest })
          }
        },
      )
      if (items.length !== m.versions.length || m.deliverableAllowed !== !!deliveryHash)
        throw new UploadError('Missing review file')
      let verified: VerifiedDelivery | undefined
      if (m.deliverableAllowed) {
        let prefetchedOrder: { ledger: number } | null | undefined
        if (orderPromise) {
          const lookup = await orderPromise
          if (!lookup.ok) throw lookup.error
          prefetchedOrder = lookup.row
        }
        verified = await licensed(sql, m, deliveryBytes!, masterBytes, prefetchedOrder)
        deliveryBytes = undefined
        masterBytes = undefined
        if (!verified) throw new UploadError('Invalid licensed delivery', 403)
      }
      if (pendingUploads.length) await Promise.all(pendingUploads)
      if (uploadFailure) throw uploadFailure.error
      const expiresAt = await publishStagedReview(sql, storage, id, token, m, items, deliveryHash, verified)
      return c.json({ id, token, expiresAt, previewAllowed:!!m.previewAllowed }, 201)
    } catch (error) {
      deliveryBytes = undefined
      masterBytes = undefined
      if (pendingUploads.length) await Promise.allSettled(pendingUploads)
      if (staged) {
        // A lost commit acknowledgement must never remove a published object.
        const pending = await sql`update review_uploads set expires_at=now() where id=${id} returning id`
        if (pending.length) {
          const removed = await Promise.allSettled(uploaded.map((k) => storage.remove(k)))
          if (removed.every((r) => r.status === 'fulfilled')) await sql`delete from review_uploads where id=${id}`
        }
      }
      if (error instanceof UploadError) return c.json({ error: error.message }, error.status)
      if (error instanceof z.ZodError) return c.json({ error: 'Invalid input' }, 400)
      throw error
    }
  })

  app.post('/list', async (c) => {
    const raw = await c.req.json().catch(() => null)
    const listSchema = auth.extend({
      limit: z.int().min(1).max(100).optional(),
      offset: z.int().min(0).max(1_000_000).optional(),
    })
    const input = listSchema.safeParse(raw)
    if (
      !input.success ||
      !(await consumeVerifiedNonce(sql, {
        wallet: input.data.wallet,
        nonceId: input.data.nonceId,
        signature: input.data.signature,
        action: 'list_reviews',
        resourceId: input.data.wallet,
      }, scope))
    )
      return c.json({ error: 'Unauthorized' }, 403)
    const hasPaging = input.data.limit !== undefined || input.data.offset !== undefined
    if (hasPaging) {
      const limit = input.data.limit ?? 20
      const offset = input.data.offset ?? 0
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from review_links where producer_wallet=${input.data.wallet}`
      const rows = await sql`select id, project_title as "projectTitle", campaign_label as "campaignLabel", status,
        last_expired_access as "lastExpiredAccess",expires_at as "expiresAt", revoked, decided_at as "decidedAt", decision_author as "decisionAuthor",
        decision_version_id as "decisionVersionId", decision_note as "decisionNote",
        delivery_version_id as "deliveryVersionId", edition_digest as "editionDigest", verified_campaign as "campaignId", preview_allowed as "previewAllowed", deliverable_allowed as "deliverableAllowed", tx_hash as "txHash"
        from review_links where producer_wallet=${input.data.wallet} order by created_at desc, id limit ${limit} offset ${offset}`
      const total = Number(countRow?.total ?? 0)
      c.header('X-Total-Count', String(total))
      c.header('X-Has-More', offset + rows.length < total ? '1' : '0')
      return c.json(await Promise.all(rows.map(async (row) => ({ ...row, ...(await details(sql, row.id, true)) }))))
    }
    const rows = await sql`select id, project_title as "projectTitle", campaign_label as "campaignLabel", status,
      last_expired_access as "lastExpiredAccess",expires_at as "expiresAt", revoked, decided_at as "decidedAt", decision_author as "decisionAuthor",
      decision_version_id as "decisionVersionId", decision_note as "decisionNote",
      delivery_version_id as "deliveryVersionId", edition_digest as "editionDigest", verified_campaign as "campaignId", preview_allowed as "previewAllowed", deliverable_allowed as "deliverableAllowed", tx_hash as "txHash"
      from review_links where producer_wallet=${input.data.wallet} order by created_at desc, id`
    return c.json(await Promise.all(rows.map(async (row) => ({ ...row, ...(await details(sql, row.id, true)) }))))
  })
  app.post('/:id/revoke', async (c) => {
    const id = z.uuid().parse(c.req.param('id'))
    const input = auth.parse(await c.req.json().catch(() => null))
    if (!(await consumeVerifiedNonce(sql, { ...input, action: 'revoke_review', resourceId: id }, scope)))
      return c.json({ error: 'Unauthorized' }, 403)
    const rows =
      await sql`update review_links set revoked=true where id=${id} and producer_wallet=${input.wallet} returning id`
    return rows.length ? c.json({ revoked: true }) : c.json({ error: 'Unavailable' }, 404)
  })

  const client = new Hono<{ Variables: { link: postgres.Row } }>()
  client.use('*', async (c, next) => {
    const token = c.req.param('token') ?? ''
    const [row] = await sql`select id,project_title as "projectTitle",campaign_label as "campaignLabel",status,
      expires_at as "expiresAt",revoked or expires_at<=now() as gone,edition_digest as "editionDigest", verified_campaign as "campaignId", preview_allowed as "previewAllowed", deliverable_allowed as "deliverableAllowed",
      order_digest as "orderDigest",tx_hash as "txHash",brief_json as "briefJson",review_kit_json as "reviewKitJson",
      deliverable_object_key as key, delivery_sha256 as checksum, delivery_version_id as "deliveryVersionId",decided_at as "decidedAt",
      decision_version_id as "decisionVersionId",decision_author as "decisionAuthor",decision_note as "decisionNote"
      from review_links where token_digest=${hash(token)}`
    if (row?.gone && c.req.method === 'GET') {
      await sql`update review_links set last_expired_access=now() where id=${row.id} and not revoked and expires_at<=now()
        and (last_expired_access is null or last_expired_access < now()-interval '1 minute')`
    }
    if (!row || row.gone) return c.json({ error: 'Unavailable' }, row ? 410 : 404)
    c.set('link', row)
    await next()
  })
  client.get('/', async (c) => {
    const { id, key, checksum: _checksum, gone: _gone, ...publicFields } = c.get('link')
    return c.json({
      ...publicFields,
      multitrack: key === 'reviews/' + id + '/licensed.stpf',
      ...(await details(sql, id)),
    })
  })
  client.get('/versions/:versionId/audio', async (c) => {
    const version = z.uuid().parse(c.req.param('versionId'))
    const [row] =
      await sql`select preview_object_key,preview_sha256 from review_versions where review_id=${c.get('link').id} and id=${version}`
    if (!row) return c.json({ error: 'Unavailable' }, 404)
    if (!row.preview_object_key.startsWith('reviews/' + c.get('link').id + '/')) throw Error('Invalid preview key')
    const bytes = await storage.get(row.preview_object_key)
    if (hash(bytes) !== row.preview_sha256) throw Error('Invalid preview')
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'audio/wav' })
  })
  client.get('/evidence', async (c) => {
    const link = c.get('link')
    if (
      !link.deliverableAllowed ||
      link.key !== 'reviews/' + link.id + '/licensed.stpf' ||
      (link.status === 'approved' && link.decisionVersionId !== link.deliveryVersionId)
    )
      return c.json({ error: 'Unavailable' }, 403)
    const bytes = await storage.get(link.key)
    if (hash(bytes) !== link.checksum) throw Error('Invalid evidence')
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="licensed.stpf"',
    })
  })
  client.on('GET', ['/deliverable', '/listening'], async (c) => {
    const link = c.get('link')
    if (
      !link.deliverableAllowed ||
      !link.key ||
      (link.status === 'approved' && link.decisionVersionId !== link.deliveryVersionId)
    )
      return c.json({ error: 'Unavailable' }, 403)
    let key = link.key
    let checksum = link.checksum
    const multitrack = key === 'reviews/' + link.id + '/licensed.stpf'
    if (multitrack) {
      const [v] =
        await sql`select preview_object_key,preview_sha256 from review_versions where id=${link.deliveryVersionId} and review_id=${link.id}`
      if (!v || v.preview_object_key !== 'reviews/' + link.id + '/0.wav') throw Error('Invalid master key')
      key = v.preview_object_key
      checksum = v.preview_sha256
    } else if (key !== 'reviews/' + link.id + '/licensed.wav') throw Error('Invalid delivery key')
    const bytes = await storage.get(key)
    if (hash(bytes) !== checksum) throw Error('Invalid delivery')
    // A verified private delivery includes listening rights. Never use the
    // audition preview or forward ancillary chunks from an embedded master.
    const listening = c.req.path.endsWith('/listening')
    const reference =
      'stemproof-' +
      (String(link.txHash ?? '')
        .replace(/[^0-9a-f]/gi, '')
        .slice(0, 12)
        .toLowerCase() || 'purchase') +
      (multitrack || listening ? '-listening.wav' : '-licensed.wav')
    return c.body(new Uint8Array(listening && !multitrack ? listeningWav(bytes) : bytes), 200, {
      'Content-Type': 'audio/wav',
      'Content-Disposition': `attachment; filename="${reference}"`,
    })
  })
  client.post('/comments', async (c) => {
    const input = comment.parse(await c.req.json().catch(() => null))
    const [row] = await sql`insert into review_comments(review_id,version_id,author_name,timestamp_ms,body,reply_to)
      select l.id,v.id,${input.authorName},${input.timestampMs},${input.body},${input.replyTo ?? null} from review_links l
      join review_versions v on v.review_id=l.id where l.id=${c.get('link').id} and v.id=${input.versionId}
      and (${input.replyTo ?? null}::uuid is null or exists(select 1 from review_comments parent
        where parent.id=${input.replyTo ?? null} and parent.review_id=l.id and parent.version_id=v.id))
      and ${input.timestampMs} <= round(v.duration_seconds*1000) and not l.revoked and l.expires_at>now()
      returning id,created_at as "createdAt"`
    return row ? c.json({ ...input, ...row }, 201) : c.json({ error: 'Invalid comment' }, 400)
  })
  client.post('/comments/:commentId/state', async (c) => {
    const id = z.uuid().parse(c.req.param('commentId'))
    const { resolved } = z.object({ resolved: z.boolean() }).parse(await c.req.json().catch(() => null))
    const [row] = await sql`update review_comments set resolved=${resolved} from review_links l
      where review_comments.id=${id} and review_comments.review_id=l.id and l.id=${c.get('link').id}
      and not l.revoked and l.expires_at>now() returning review_comments.id,resolved`
    return row ? c.json(row) : c.json({ error: 'Invalid comment' }, 400)
  })
  client.get('/previews/:request', async (c) => {
    const link = c.get('link')
    const request = z.uuid().parse(c.req.param('request'))
    const [row] = await sql`select v.preview_object_key as key,v.preview_sha256 as checksum from review_links l
      join review_decisions d on d.review_id=l.id and d.request_id=${request}
      join review_versions v on v.review_id=l.id and v.id=d.version_id
      where l.id=${link.id} and l.preview_allowed and not l.revoked and l.expires_at>now()
      and (l.deliverable_object_key is distinct from 'reviews/'||l.id::text||'/licensed.stpf'
           or (l.deliverable_allowed and l.delivery_version_id=d.version_id))
      and l.status='approved' and d.status=l.status and d.version_id=l.decision_version_id
      and d.id=(select max(id) from review_decisions where review_id=l.id)
      and d.receipt->'event'->>'previewHash'=v.preview_sha256`
    if (!row || !row.key.startsWith('reviews/' + link.id + '/') || !/^[0-5]\.wav$/.test(row.key.split('/').at(-1)))
      return c.json({ error: 'Unavailable' }, 403)
    const bytes = await storage.get(row.key)
    if (hash(bytes) !== row.checksum) throw Error('Invalid preview')
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'audio/wav' })
  })
  client.post('/decision', async (c) => {
    const input = decision.parse(await c.req.json().catch(() => null))
    const e = input.event
    if (e.reviewId !== c.get('link').id) return c.json({ error: 'Invalid review' }, 400)
    const receipt = await sql.begin(async (tx) => {
      const [row] = await tx`select l.*,v.preview_sha256,v.version_number,v.label from review_links l
        join review_versions v on v.review_id=l.id and v.id=${e.versionId}
        where l.id=${e.reviewId} for update of l`
      if (
        !row ||
        row.revoked ||
        row.preview_sha256 !== e.previewHash ||
        row.campaign_label !== e.campaignLabel ||
        row.version_number !== e.versionNumber ||
        row.label !== e.label ||
        (row.delivery_version_id === e.versionId ? row.edition_digest : null) !== e.editionDigest ||
        (row.delivery_version_id === e.versionId ? row.order_digest : null) !== e.orderDigest ||
        (row.delivery_version_id === e.versionId ? row.verified_campaign : null) !== e.campaignId
      )
        return
      const publicKey = createPublicKey({
        format: 'der',
        type: 'spki',
        key: Buffer.from('302a300506032b6570032100' + e.browserKey, 'hex'),
      })
      if (!verify(null, encodeFields(eventFields(e)), publicKey, Buffer.from(input.browserSignature, 'hex'))) return
      const [active] =
        await tx`select clock_timestamp() as stamp from review_links where id=${e.reviewId} and expires_at>clock_timestamp()`
      if (!active) return
      const [old] =
        await tx`select receipt from review_decisions where review_id=${e.reviewId} and request_id=${e.requestId}`
      if (old) return old.receipt.browserSignature === input.browserSignature ? (old.receipt as Receipt) : undefined
      const key = signingKey()
      if (!key) throw Error('Review signing unavailable')
      const keyId = hash(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32))
      const accepted = {
        ...input,
        schema: 'stemproof/decision/1' as const,
        decisionId: randomUUID(),
        decidedAt: new Date(active.stamp).toISOString(),
        keyId,
      }
      const saved = {
        ...accepted,
        serviceSignature: sign(null, encodeFields(receiptFields(accepted)), key).toString('hex'),
      }
      await tx`insert into review_decisions(review_id,version_id,status,author_name,note,decided_at,request_id,receipt)
        values(${e.reviewId},${e.versionId},${e.decision},${e.authorName},${e.note},${saved.decidedAt},${e.requestId},${JSON.stringify(saved)}::text::jsonb)`
      await tx`update review_links set status=${e.decision},decided_at=${saved.decidedAt},decision_author=${e.authorName},
        decision_note=${e.note},decision_version_id=${e.versionId} where id=${e.reviewId}`
      return saved
    })
    return receipt ? c.json(receipt) : c.json({ error: 'Invalid decision' }, 400)
  })
  app.route('/:token', client)
  return app
}
