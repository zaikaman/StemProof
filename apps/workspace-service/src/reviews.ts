import { ARRANGEMENT as current, HISTORICAL_ARRANGEMENT as previous } from '../../../packages/stellar/src/deployment.ts'
import { receiveReview, UploadError } from './reviewUpload.ts'
import { backupLimit, deliveryLimit, previewLimit } from './r2.ts'
import { encodeFields, eventFields, receiptFields, type Receipt } from '../../../packages/ui/src/receipt.ts'
import { createPrivateKey, createPublicKey, sign, verify, createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { listeningWav, review, verifiedDelivery } from '../../../generated/stemproof.js'
import type { Storage } from './catalog.ts'
import { consumeVerifiedNonce } from './authNonce.ts'

const hash = (token: string | Uint8Array) => createHash('sha256').update(token).digest('hex')
const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
const policy = JSON.parse(readFileSync(new URL('../../../fixtures/trust/policy.json', import.meta.url), 'utf8'))
const enrollment = readFileSync(
  new URL('../../../fixtures/receipts/arrangement/policy.json', import.meta.url),
  'utf8',
)
const text = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^\P{Cc}*$/u)
    .trim()
const auth = z.object({ wallet: z.string(), nonceId: z.uuid(), signature: z.string() })
const metadata = auth
  .extend({
    projectTitle: text(120).min(1),
    campaignLabel: text(240),
    expiresInHours: z.int().min(1).max(336),
    multitrack: z.boolean().default(false),
    previewAllowed: z.boolean().optional(),
    deliverableAllowed: z.boolean(),
    orderId: z.string().optional(),
    orderDigest: z.string().optional(),
    txHash: z.string().optional(),
    briefJson: z.string().max(131072).optional(),
    reviewKitJson: z.string().max(300000).optional(),
    deliveryIndex: z.int().nonnegative().optional(),
    versions: z
      .array(
        z.object({
          sourceProject: z.uuid().optional(),
          sourceVersion: z.uuid().optional(),
          draftDigest: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
          versionNumber: z.int().positive().max(100000),
          label: text(80).min(1),
          notes: text(1000),
          recipeHex: z
            .string()
            .max(24576)
            .regex(/^(?:0100[a-f0-9]{110}|0[23]0[01](?:[a-f0-9]{2}){29,})$/),
          durationSeconds: z.number().positive().max(120),
        }),
      )
      .min(1)
      .max(6),
  })
  .superRefine((value, ctx) => {
    // A recut must go through licensed() and match its verified sidecar.
    if (!value.multitrack && value.versions.some(v => v.recipeHex.slice(2, 4) === '01')) {
      ctx.addIssue({ code: 'custom', message: 'A recut needs a licensed multitrack delivery.' })
    }
    if (
      value.multitrack &&
      (!value.deliverableAllowed ||
        value.versions.length !== 1 ||
        value.deliveryIndex !== 0 ||
        value.versions[0]?.recipeHex.startsWith('01'))
    ) {
      ctx.addIssue({ code: 'custom', message: 'A licensed multitrack link needs one exact master and its backup.' })
    }
    const seen = new Set<number>()
    value.versions.forEach((version, index) => {
      if (seen.has(version.versionNumber)) {
        ctx.addIssue({
          code: 'custom',
          path: ['versions', index, 'versionNumber'],
          message: 'Duplicate version number',
        })
      }
      seen.add(version.versionNumber)
    })
  })
const author = z.object({ authorName: text(80).min(1), versionId: z.uuid() })
const comment = author.extend({
  replyTo: z.uuid().optional(),
  timestampMs: z.int().nonnegative(),
  body: text(1500).min(1),
})
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const decision = z.strictObject({
  browserSignature: z.string().regex(/^[a-f0-9]{128}$/),
  event: author
    .extend({
      decision: z.enum(['approved', 'changes_requested']),
      note: text(1500),
      requestId: z.uuid(),
      browserKey: digest,
      reviewId: z.uuid(),
      versionNumber: z.int().positive(),
      label: text(80),
      previewHash: digest,
      editionDigest: digest.nullable(),
      campaignLabel: text(240),
      campaignId: digest.nullable(),
      orderDigest: digest.nullable(),
    })
    .strict(),
})
function signingKey() {
  const seed = process.env.REVIEW_SIGNING_SEED
  if (!seed || !digest.safeParse(seed).success) return
  return createPrivateKey({
    format: 'der',
    type: 'pkcs8',
    key: Buffer.from('302e020100300506032b657004220420' + seed, 'hex'),
  })
}
type Metadata = z.infer<typeof metadata>

// Only accept canonical stereo PCM16. Reject ancillary chunks so an embedded private
// license or source recording cannot accidentally travel with an audition.
function validatePreview(data: Buffer, length: number, version: Metadata['versions'][number]) {
  const recipe = Buffer.from(version.recipeHex, 'hex')
  const frames = recipe.readUInt32BE(2)
  if (recipe[0] !== 1 && recipe.length !== 10 + recipe[7]! * 7 + recipe.readUInt16BE(8) * (recipe[0] === 3 ? 22 : 14))
    throw new UploadError('Invalid multitrack preview')
  if (
    data.length !== 44 ||
    length !== 44 + frames * 4 ||
    frames / 48000 !== version.durationSeconds ||
    data.toString('latin1', 0, 4) !== 'RIFF' ||
    data.readUInt32LE(4) !== length - 8 ||
    data.toString('latin1', 8, 16) !== 'WAVEfmt ' ||
    data.readUInt32LE(16) !== 16 ||
    data.readUInt16LE(20) !== 1 ||
    data.readUInt16LE(22) !== 2 ||
    data.readUInt32LE(24) !== 48000 ||
    data.readUInt32LE(28) !== 192000 ||
    data.readUInt16LE(32) !== 4 ||
    data.readUInt16LE(34) !== 16 ||
    data.toString('latin1', 36, 40) !== 'data' ||
    data.readUInt32LE(40) !== length - 44
  )
    throw new UploadError('Invalid preview')
}

async function licensed(
  sql: postgres.Sql,
  m: Omit<Metadata, 'nonceId' | 'signature'>,
  bytes: Uint8Array,
  master?: Uint8Array,
) {
  if (!m.orderId || !m.orderDigest || !m.txHash || !m.briefJson || !m.reviewKitJson) return
  const [order] = await sql`select ledger from license_orders where payer_wallet=${m.wallet}
    and order_id=${m.orderId} and order_digest=${m.orderDigest} and tx_hash=${m.txHash}`
  if (!order) return
  try {
    const kit = JSON.parse(m.reviewKitJson)
    const setup = JSON.parse(kit.policy)
    if (m.multitrack) {
      const ARRANGEMENT = setup.epoch === previous.epoch ? previous : current
      if (
        !master ||
        kit.validators !== validators ||
        setup.checkout !== ARRANGEMENT.checkout ||
        setup.epoch !== ARRANGEMENT.epoch ||
        setup.deploymentWasmHash !== ARRANGEMENT.deploymentWasmHash ||
        setup.networkPassphrase !== ARRANGEMENT.networkPassphrase ||
        setup.nativeSac !== ARRANGEMENT.nativeSac ||
        setup.firstLedger !== ARRANGEMENT.firstLedger ||
        (setup.signers?.length && kit.policy !== enrollment)
      )
        return
      const checked = JSON.parse(
        verifiedDelivery(master, bytes, Buffer.from(m.briefJson), Buffer.from(kit.policy), Buffer.from(validators)),
      )
      if (
        checked.ledger !== order.ledger ||
        checked.orderDigest !== m.orderDigest ||
        checked.txHash !== m.txHash ||
        checked.orderId !== m.orderId ||
        checked.payer !== m.wallet ||
        checked.recipe !== m.versions[0]?.recipeHex
      )
        return
      return { index: 0, editionDigest: checked.editionDigest as string }
    }
    if (
      kit.validators !== validators ||
      setup.checkout !== policy.checkout ||
      setup.epoch !== policy.epoch ||
      setup.networkPassphrase !== policy.networkPassphrase ||
      setup.deploymentWasmHash !== policy.deploymentWasmHash ||
      setup.nativeSac !== policy.nativeSac
    )
      return
    const { report, manifest } = JSON.parse(
      review(bytes, undefined, Buffer.from(m.briefJson), Buffer.from(kit.policy), Buffer.from(validators)),
    )
    const index = m.deliveryIndex ?? m.versions.findIndex((v) => v.recipeHex === manifest.edition.recipe)
    if (
      report.overall !== 'pass' ||
      report.context.orderDigest !== m.orderDigest ||
      report.context.ledger !== order.ledger ||
      manifest.edition.transactionHash !== m.txHash ||
      manifest.purchase.orderId !== m.orderId ||
      manifest.edition.recipe !== m.versions[index]?.recipeHex
    )
      return
    return { index, editionDigest: report.context.editionDigest as string }
  } catch {
    return
  }
}

async function details(sql: postgres.Sql, id: string, producer = false) {
  const versions = producer
    ? await sql`select id,preview_sha256 as "previewHash",label,notes,version_number as "versionNumber",duration_seconds as "durationSeconds",
        source_project as "sourceProject", source_version as "sourceVersion", draft_digest as "draftDigest"
        from review_versions where review_id=${id} order by version_number`
    : await sql`select id,preview_sha256 as "previewHash",label,notes,version_number as "versionNumber",duration_seconds as "durationSeconds"
        from review_versions where review_id=${id} order by version_number`
  const comments = await sql`select id, version_id as "versionId", author_name as "authorName",
    timestamp_ms as "timestampMs",body,resolved,reply_to as "replyTo",created_at as "createdAt" from review_comments
    where review_id=${id} order by created_at`
  const decisions =
    await sql`select d.receipt,d.status,d.author_name as "authorName",d.note,d.version_id as "versionId",
    d.decided_at as "decidedAt",v.preview_sha256 as "previewHash" from review_decisions d
    left join review_versions v on v.id=d.version_id where d.review_id=${id} order by d.id`
  return { reviewId: id, versions, comments, decisions, commentCount: comments.length }
}

type StagedVersion = Metadata['versions'][number] & { id: string; key: string; checksum: string }

// Called after wallet authorization and streaming into private staging storage.
export async function publishStagedReview(
  sql: postgres.Sql,
  storage: Storage,
  id: string,
  token: string,
  m: Omit<Metadata, 'nonceId' | 'signature'>,
  items: StagedVersion[],
  deliveryHash?: string,
) {
  const deliveryKey = 'reviews/' + id + (m.multitrack ? '/licensed.stpf' : '/licensed.wav')
  // WASM requires contiguous input. Read back just the staged delivery, verify
  // its digest and license, then atomically publish the private link.
  const key = deliveryHash ? deliveryKey : null
  let delivery: { index: number; editionDigest: string } | undefined
  if (key) {
    const bytes = await storage.get(key)
    if (hash(bytes) !== deliveryHash) throw Error('Stored delivery mismatch')
    const master = m.multitrack ? await storage.get(items[0]!.key) : undefined
    if (master && hash(master) !== items[0]!.checksum) throw Error('Stored master mismatch')
    delivery = await licensed(sql, m, bytes, master)
    if (!delivery) throw new UploadError('Invalid licensed delivery', 403)
  }
  const expiresAt = new Date(Date.now() + m.expiresInHours * 3600000).toISOString()
  await sql.begin(async (tx) => {
    const claimed = await tx`delete from review_uploads where id=${id} and expires_at>now() returning id`
    if (!claimed.length) throw new UploadError('Review upload expired')
    await tx`insert into review_links(id,token_digest,producer_wallet,project_title,campaign_label,expires_at,
          edition_digest,verified_campaign,preview_allowed,deliverable_allowed,deliverable_object_key,order_id,order_digest,tx_hash,brief_json,review_kit_json,delivery_version_id,delivery_sha256)
          values(${id},${hash(token)},${m.wallet},${m.projectTitle},${m.campaignLabel},${expiresAt},
          ${delivery?.editionDigest ?? null},${delivery ? (JSON.parse(m.briefJson!).campaignId ?? null) : null},${!!m.previewAllowed},${!!delivery},${key},${delivery ? m.orderId! : null},${delivery ? m.orderDigest! : null},
          ${delivery ? m.txHash! : null},${delivery ? m.briefJson! : null},${delivery ? m.reviewKitJson! : null},
          ${delivery ? items[delivery.index]!.id : null},${deliveryHash ?? null})`
    for (const v of items) {
      await tx`insert into review_versions(id,review_id,version_number,label,notes,recipe_hex,preview_object_key,duration_seconds,preview_sha256,source_project,source_version,draft_digest)
            values(${v.id},${id},${v.versionNumber},${v.label},${v.notes},${v.recipeHex},${v.key},${v.durationSeconds},${v.checksum},
              ${v.sourceProject ?? null},${v.sourceVersion ?? null},${v.draftDigest ?? null})`
    }
  })

  return expiresAt
}

export function reviews(sql: postgres.Sql, storage: Storage) {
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
    let deliveryKey = 'reviews/' + id + '/licensed.wav'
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
          if (!(await consumeVerifiedNonce(sql, { ...auth.parse(m), action: 'create_review', resourceId: m.wallet })))
            throw new UploadError('Unauthorized', 403)
          await sql`insert into review_uploads(id,preview_count,has_delivery)
          values(${id},${m.versions.length},${m.deliverableAllowed})`
          staged = true
        },
        async (name, file) => {
          const i = items.length
          const version = m.versions[i]
          const isDelivery = name === 'deliverable'
          if (isDelivery ? !m.deliverableAllowed || version || deliveryHash : !version || name !== 'v' + i)
            throw new UploadError('Unexpected review file')
          const key = isDelivery ? deliveryKey : 'reviews/' + id + '/' + i + '.wav'
          const checksum = createHash('sha256')
          async function* checked() {
            let length = 0
            const header = Buffer.alloc(44)
            for await (const chunk of file) {
              if (length < 44) header.set(chunk.subarray(0, 44 - length), length)
              length += chunk.byteLength
              if (length > (isDelivery ? (m.multitrack ? backupLimit : deliveryLimit) : previewLimit))
                throw new UploadError('Review file too large', 413)
              checksum.update(chunk)
              yield chunk
            }
            if (length <= 44) throw new UploadError('Empty recording')
            if (!isDelivery) validatePreview(header, length, version!)
          }
          uploaded.push(key)
          await storage.put(key, checked())
          const digest = checksum.digest('hex')
          if (isDelivery) deliveryHash = digest
          else items.push({ ...version!, id: randomUUID(), key, checksum: digest })
        },
      )
      if (items.length !== m.versions.length || m.deliverableAllowed !== !!deliveryHash)
        throw new UploadError('Missing review file')
      const expiresAt = await publishStagedReview(sql, storage, id, token, m, items, deliveryHash)
      return c.json({ id, token, expiresAt, previewAllowed:!!m.previewAllowed }, 201)
    } catch (error) {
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

  app.get('/', async (c) => {
    const input = auth.safeParse(c.req.query())
    if (
      !input.success ||
      !(await consumeVerifiedNonce(sql, {
        ...input.data,
        action: 'list_reviews',
        resourceId: input.data.wallet,
      }))
    )
      return c.json({ error: 'Unauthorized' }, 403)
    const rawLimit = c.req.query('limit')
    const rawOffset = c.req.query('offset')
    const hasPaging = (rawLimit !== undefined && rawLimit !== '') || (rawOffset !== undefined && rawOffset !== '')
    if (hasPaging) {
      const page = z.strictObject({
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
      }).parse({
        ...(rawLimit !== undefined && rawLimit !== '' ? { limit: rawLimit } : {}),
        ...(rawOffset !== undefined && rawOffset !== '' ? { offset: rawOffset } : {}),
      })
      const limit = page.limit ?? 20
      const offset = page.offset ?? 0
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
    if (!(await consumeVerifiedNonce(sql, { ...input, action: 'revoke_review', resourceId: id })))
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

// Keep the digest tombstone for 410. Failed deletes remain eligible on the next pass.
export async function pruneReviews(sql: postgres.Sql, storage: Storage) {
  // Claim expired uploads by updating them first. This serializes against
  // publication, which consumes the staging row inside its SQL transaction.
  const abandoned = await sql`update review_uploads set expires_at=now()
    where id in (select id from review_uploads where expires_at <= now() order by expires_at limit 100)
    returning id,preview_count,has_delivery`
  for (const row of abandoned) {
    const prefix = 'reviews/' + row.id + '/'
    for (let i = 0; i < row.preview_count; i++) await storage.remove(prefix + i + '.wav')
    if (row.has_delivery) {
      await storage.remove(prefix + 'licensed.wav')
      await storage.remove(prefix + 'licensed.stpf')
    }
    await sql`delete from review_uploads where id=${row.id}`
  }
  const rows = await sql`select id,deliverable_object_key from review_links where pruned_at is null
    and (revoked or expires_at<=now()) order by expires_at limit 100`
  for (const row of rows) {
    const items = await sql`select preview_object_key from review_versions where review_id=${row.id}`
    const prefix = 'reviews/' + row.id + '/'
    if (
      items.some((item) => !item.preview_object_key.startsWith(prefix)) ||
      (row.deliverable_object_key &&
        row.deliverable_object_key !== prefix + 'licensed.wav' &&
        row.deliverable_object_key !== prefix + 'licensed.stpf')
    ) {
      throw Error('Invalid review object key')
    }
    for (const item of items) await storage.remove(item.preview_object_key)
    if (row.deliverable_object_key) await storage.remove(row.deliverable_object_key)
    await sql`update review_links set pruned_at=now(),deliverable_object_key=null,brief_json=null,review_kit_json=null
      where id=${row.id}`
  }
}
