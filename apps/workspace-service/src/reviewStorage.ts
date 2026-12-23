import { backupLimit, deliveryLimit, previewLimit } from './r2.ts'
import type postgres from 'postgres'
import type { Storage } from './catalog.ts'
import { createHash } from 'node:crypto'
import { UploadError } from './reviewUpload.ts'
import { validatePreview, type Metadata } from './reviewInput.ts'

export async function storeReviewFile(storage: Storage, key: string, file: AsyncIterable<Uint8Array>,
  multitrack: boolean, version?: Metadata['versions'][number]) {
  const isDelivery = !version
  const checksum = createHash('sha256')
  async function* checked() {
    let length = 0
    const header = Buffer.alloc(44)
    for await (const chunk of file) {
      if (length < 44) header.set(chunk.subarray(0, 44 - length), length)
      length += chunk.byteLength
      if (length > (isDelivery ? (multitrack ? backupLimit : deliveryLimit) : previewLimit))
        throw new UploadError('Review file too large', 413)
      checksum.update(chunk)
      yield chunk
    }
    if (length <= 44) throw new UploadError('Empty recording')
    if (!isDelivery) validatePreview(header, length, version!)
  }
  await storage.put(key, checked())
  return checksum.digest('hex')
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
