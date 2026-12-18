import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { review } from '../../../generated/stemproof.js'
import type { Storage } from './catalog.ts'
import { consumeVerifiedNonce } from './authNonce.ts'

const hash = (token: string | Uint8Array) => createHash('sha256').update(token).digest('hex')
const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
const policy = JSON.parse(readFileSync(new URL('../../../fixtures/trust/policy.json', import.meta.url), 'utf8'))
const text = (max: number) => z.string().max(max).regex(/^\P{Cc}*$/u).trim()
const auth = z.object({ wallet: z.string(), nonceId: z.uuid(), signature: z.string() })
const metadata = auth.extend({
  projectTitle: text(120).min(1), campaignLabel: text(240), expiresInHours: z.int().min(1).max(336),
  deliverableAllowed: z.boolean(), orderId: z.string().optional(), orderDigest: z.string().optional(),
  txHash: z.string().optional(), briefJson: z.string().max(131072).optional(),
  reviewKitJson: z.string().max(300000).optional(), deliveryIndex: z.int().nonnegative().optional(),
  versions: z.array(z.object({
    label: text(80).min(1), notes: text(1000), recipeHex: z.string().regex(/^0100[a-f0-9]{110}$/),
    durationSeconds: z.number().positive().max(120),
  })).min(1).max(6),
})
const author = z.object({ authorName: text(80).min(1), versionId: z.uuid() })
const comment = author.extend({ timestampMs: z.int().nonnegative(), body: text(1500).min(1) })
const decision = author.extend({
  decision: z.enum(['approved', 'changes_requested']), versionId: z.uuid().optional(), note: text(1500).optional(),
})
const MiB = 1024 * 1024
type Metadata = z.infer<typeof metadata>

// Only accept canonical stereo PCM16. Reject ancillary chunks so an embedded private
// license or source recording cannot accidentally travel with an audition.
async function preview(file: FormDataEntryValue | null, version: Metadata['versions'][number]) {
  if (!(file instanceof File) || file.size > 16 * MiB || file.size <= 44) return
  const data = Buffer.from(await file.arrayBuffer())
  const frames = Buffer.from(version.recipeHex, 'hex').readUInt32BE(2)
  if (data.length !== 44 + frames * 4 || frames / 48000 !== version.durationSeconds ||
      data.toString('latin1', 0, 4) !== 'RIFF' || data.readUInt32LE(4) !== data.length - 8 ||
      data.toString('latin1', 8, 16) !== 'WAVEfmt ' || data.readUInt32LE(16) !== 16 ||
      data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 2 || data.readUInt32LE(24) !== 48000 ||
      data.readUInt32LE(28) !== 192000 || data.readUInt16LE(32) !== 4 || data.readUInt16LE(34) !== 16 ||
      data.toString('latin1', 36, 40) !== 'data' || data.readUInt32LE(40) !== data.length - 44) return
  return data
}

async function licensed(sql: postgres.Sql, m: Metadata, file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size > 42 * MiB || !m.orderId || !m.orderDigest ||
      !m.txHash || !m.briefJson || !m.reviewKitJson) return
  const [order] = await sql`select ledger from license_orders where payer_wallet=${m.wallet}
    and order_id=${m.orderId} and order_digest=${m.orderDigest} and tx_hash=${m.txHash}`
  if (!order) return
  const bytes = Buffer.from(await file.arrayBuffer())
  try {
    const kit = JSON.parse(m.reviewKitJson)
    const setup = JSON.parse(kit.policy)
    if (kit.validators !== validators || setup.checkout !== policy.checkout ||
        setup.epoch !== policy.epoch || setup.networkPassphrase !== policy.networkPassphrase ||
        setup.deploymentWasmHash !== policy.deploymentWasmHash || setup.nativeSac !== policy.nativeSac) return
    const { report, manifest } = JSON.parse(review(bytes, undefined, Buffer.from(m.briefJson),
      Buffer.from(kit.policy), Buffer.from(validators)))
    const index = m.deliveryIndex ?? m.versions.findIndex(v => v.recipeHex === manifest.edition.recipe)
    if (report.overall !== 'pass' || report.context.orderDigest !== m.orderDigest ||
        report.context.ledger !== order.ledger || manifest.edition.transactionHash !== m.txHash ||
        manifest.purchase.orderId !== m.orderId || manifest.edition.recipe !== m.versions[index]?.recipeHex) return
    return { bytes, index }
  } catch { return }
}

async function details(sql: postgres.Sql, id: string) {
  const versions = await sql`select id,label,notes,version_number as "versionNumber",duration_seconds as "durationSeconds"
    from review_versions where review_id=${id} order by version_number`
  const comments = await sql`select id, version_id as "versionId", author_name as "authorName",
    timestamp_ms as "timestampMs",body,created_at as "createdAt" from review_comments
    where review_id=${id} order by created_at`
  return { versions, comments, commentCount: comments.length }
}

export function reviews(sql: postgres.Sql, storage: Storage) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.post('/', async c => {
    const form = await c.req.formData().catch(() => null)
    if (!form) return c.json({ error: 'Invalid upload' }, 400)
    let raw: unknown
    try { raw = JSON.parse(String(form.get('metadata'))) }
    catch { return c.json({ error: 'Invalid metadata' }, 400) }
    const m = metadata.parse(raw)
    if (!await consumeVerifiedNonce(sql, { ...auth.parse(m), action: 'create_review', resourceId: m.wallet }))
      return c.json({ error: 'Unauthorized' }, 403)
    const delivery = m.deliverableAllowed ? await licensed(sql, m, form.get('deliverable')) : undefined
    if (m.deliverableAllowed && !delivery) return c.json({ error: 'Invalid licensed delivery' }, 403)
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    const items: (Metadata['versions'][number] & { id: string; key: string; bytes: Buffer })[] = []
    for (const [i, version] of m.versions.entries()) {
      const bytes = await preview(form.get('v' + i), version)
      if (!bytes) return c.json({ error: 'Invalid preview' }, 400)
      items.push({ ...version, bytes, id: randomUUID(), key: 'reviews/' + id + '/' + i + '.wav' })
    }
    const key = delivery ? 'reviews/' + id + '/licensed.wav' : null
    const uploaded: string[] = []
    try {
      for (const item of items) {
        await storage.put(item.key, item.bytes)
        uploaded.push(item.key)
      }
      if (key && delivery) {
        await storage.put(key, delivery.bytes)
        uploaded.push(key)
      }
      const expiresAt = new Date(Date.now() + m.expiresInHours * 3600000).toISOString()
      await sql.begin(async tx => {
        await tx`insert into review_links(id,token_digest,producer_wallet,project_title,campaign_label,expires_at,
          deliverable_allowed,deliverable_object_key,order_id,order_digest,tx_hash,brief_json,review_kit_json,delivery_version_id,delivery_sha256)
          values(${id},${hash(token)},${m.wallet},${m.projectTitle},${m.campaignLabel},${expiresAt},
          ${!!delivery},${key},${delivery ? m.orderId! : null},${delivery ? m.orderDigest! : null},
          ${delivery ? m.txHash! : null},${delivery ? m.briefJson! : null},${delivery ? m.reviewKitJson! : null},
          ${delivery ? items[delivery.index]!.id : null},${delivery ? hash(delivery.bytes) : null})`
        for (const [i, v] of items.entries()) {
          await tx`insert into review_versions(id,review_id,version_number,label,notes,recipe_hex,preview_object_key,duration_seconds,preview_sha256)
            values(${v.id},${id},${i+1},${v.label},${v.notes},${v.recipeHex},${v.key},${v.durationSeconds},${hash(v.bytes)})`
        }
      })
      return c.json({ id, token, expiresAt }, 201)
    } catch (error) {
      await Promise.allSettled(uploaded.map(k => storage.remove(k)))
      throw error
    }
  })

  app.get('/', async c => {
    const input = auth.safeParse(c.req.query())
    if (!input.success || !await consumeVerifiedNonce(sql, {
      ...input.data, action: 'list_reviews', resourceId: input.data.wallet,
    })) return c.json({ error: 'Unauthorized' }, 403)
    const rows = await sql`select id, project_title as "projectTitle", campaign_label as "campaignLabel", status,
      expires_at as "expiresAt", revoked, decided_at as "decidedAt", decision_author as "decisionAuthor",
      decision_version_id as "decisionVersionId",decision_note as "decisionNote"
      from review_links where producer_wallet=${input.data.wallet} order by created_at desc`
    return c.json(await Promise.all(rows.map(async row => ({ ...row, ...await details(sql, row.id) }))))
  })
  app.post('/:id/revoke', async c => {
    const id = z.uuid().parse(c.req.param('id'))
    const input = auth.parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...input, action: 'revoke_review', resourceId: id }))
      return c.json({ error: 'Unauthorized' }, 403)
    const rows = await sql`update review_links set revoked=true where id=${id} and producer_wallet=${input.wallet} returning id`
    return rows.length ? c.json({ revoked: true }) : c.json({ error: 'Unavailable' }, 404)
  })

  const client = new Hono<{ Variables: { link: postgres.Row } }>()
  client.use('*', async (c, next) => {
    const token = c.req.param('token') ?? ''
    const [row] = await sql`select id,project_title as "projectTitle",campaign_label as "campaignLabel",status,
      expires_at as "expiresAt",revoked or expires_at<=now() as gone,deliverable_allowed as "deliverableAllowed",
      order_digest as "orderDigest",tx_hash as "txHash",brief_json as "briefJson",review_kit_json as "reviewKitJson",
      deliverable_object_key as key, delivery_sha256 as checksum, delivery_version_id as "deliveryVersionId",decided_at as "decidedAt",
      decision_version_id as "decisionVersionId",decision_author as "decisionAuthor",decision_note as "decisionNote"
      from review_links where token_digest=${hash(token)}`
    if (!row || row.gone) return c.json({ error: 'Unavailable' }, row ? 410 : 404)
    c.set('link', row)
    await next()
  })
  client.get('/', async c => {
    const { id, key, checksum, gone, ...publicFields } = c.get('link')
    return c.json({ ...publicFields, ...await details(sql, id) })
  })
  client.get('/versions/:versionId/audio', async c => {
    const version = z.uuid().parse(c.req.param('versionId'))
    const [row] = await sql`select preview_object_key,preview_sha256 from review_versions where review_id=${c.get('link').id} and id=${version}`
    if (!row) return c.json({ error: 'Unavailable' }, 404)
    if (!row.preview_object_key.startsWith('reviews/' + c.get('link').id + '/')) throw Error('Invalid preview key')
    const bytes = await storage.get(row.preview_object_key)
    if (hash(bytes) !== row.preview_sha256) throw Error('Invalid preview')
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'audio/wav' })
  })
  client.get('/deliverable', async c => {
    const link = c.get('link')
    if (!link.deliverableAllowed || !link.key) return c.json({ error: 'Unavailable' }, 403)
    if (link.key !== 'reviews/' + link.id + '/licensed.wav') throw Error('Invalid delivery key')
    const bytes = await storage.get(link.key)
    if (hash(bytes) !== link.checksum) throw Error('Invalid delivery')
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': 'audio/wav', 'Content-Disposition': 'attachment; filename="licensed.wav"',
    })
  })
  client.post('/comments', async c => {
    const input = comment.parse(await c.req.json().catch(() => null))
    const [row] = await sql`insert into review_comments(review_id,version_id,author_name,timestamp_ms,body)
      select l.id,v.id,${input.authorName},${input.timestampMs},${input.body} from review_links l
      join review_versions v on v.review_id=l.id where l.id=${c.get('link').id} and v.id=${input.versionId}
      and ${input.timestampMs} <= round(v.duration_seconds*1000) and not l.revoked and l.expires_at>now()
      returning id,created_at as "createdAt"`
    return row ? c.json({ ...input, ...row }, 201) : c.json({ error: 'Invalid comment' }, 400)
  })
  client.post('/decision', async c => {
    const input = decision.parse(await c.req.json().catch(() => null))
    const version = input.versionId ?? null
    const [row] = await sql`update review_links set status=${input.decision},decided_at=now(),
      decision_author=${input.authorName},decision_note=${input.note ?? ''},decision_version_id=${version}
      where id=${c.get('link').id} and not revoked and expires_at>now() and
      (${version}::uuid is null or exists(select 1 from review_versions where review_id=review_links.id and id=${version}))
      returning status,decided_at as "decidedAt"`
    return row ? c.json(row) : c.json({ error: 'Invalid decision' }, 400)
  })
  app.route('/:token', client)
  return app
}

// Keep the digest tombstone for 410. Failed deletes remain eligible on the next pass.
export async function pruneReviews(sql: postgres.Sql, storage: Storage) {
  const rows = await sql`select id,deliverable_object_key from review_links where pruned_at is null
    and (revoked or expires_at<=now()) order by expires_at limit 100`
  for (const row of rows) {
    const items = await sql`select preview_object_key from review_versions where review_id=${row.id}`
    const prefix = 'reviews/' + row.id + '/'
    if (items.some(item => !item.preview_object_key.startsWith(prefix)) ||
        (row.deliverable_object_key && row.deliverable_object_key !== prefix + 'licensed.wav')) {
      throw Error('Invalid review object key')
    }
    for (const item of items) await storage.remove(item.preview_object_key)
    if (row.deliverable_object_key) await storage.remove(row.deliverable_object_key)
    await sql`update review_links set pruned_at=now(),deliverable_object_key=null,brief_json=null,review_kit_json=null
      where id=${row.id}`
  }
}
