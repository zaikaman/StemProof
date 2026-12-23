import type postgres from 'postgres'
import type { Storage } from './catalog.ts'
import { createHash } from 'node:crypto'
import { UploadError } from './reviewUpload.ts'
import type { Metadata } from './reviewInput.ts'
import { licensed } from './reviewEvidence.ts'

export const hash = (token: string | Uint8Array) => createHash('sha256').update(token).digest('hex')

export async function details(sql: postgres.Sql, id: string, producer = false) {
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

export type StagedVersion = Metadata['versions'][number] & { id: string; key: string; checksum: string }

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
