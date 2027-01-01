import { backupLimit, deliveryLimit, previewLimit } from './r2.ts'
import type postgres from 'postgres'
import type { Storage } from './catalog.ts'
import { createHash } from 'node:crypto'
import { UploadError } from './reviewUpload.ts'
import { validatePreview, type Metadata } from './reviewInput.ts'

export async function* validateReviewStream(
  file: AsyncIterable<Uint8Array>,
  multitrack: boolean,
  version: Metadata['versions'][number] | undefined,
  checksum: ReturnType<typeof createHash>,
  onChunk?: (chunk: Uint8Array) => void,
) {
  const isDelivery = !version
  const maxBytes = isDelivery ? (multitrack ? backupLimit : deliveryLimit) : previewLimit
  let length = 0
  const header = Buffer.alloc(44)
  for await (const chunk of file) {
    if (length < 44) header.set(chunk.subarray(0, 44 - length), length)
    length += chunk.byteLength
    if (length > maxBytes) throw new UploadError('Review file too large', 413)
    checksum.update(chunk)
    onChunk?.(chunk)
    yield chunk
  }
  if (length <= 44) throw new UploadError('Empty recording')
  if (!isDelivery) validatePreview(header, length, version!)
}

function assembleChunks(chunks: Uint8Array[], total: number): Buffer {
  if (chunks.length === 1) {
    const only = chunks[0]!
    chunks.length = 0
    return Buffer.isBuffer(only) ? only : Buffer.from(only.buffer, only.byteOffset, only.byteLength)
  }
  const combined = Buffer.concat(chunks, total)
  chunks.length = 0
  return combined
}

export async function storeReviewFile(storage: Storage, key: string, file: AsyncIterable<Uint8Array>,
  multitrack: boolean, version?: Metadata['versions'][number]) {
  const checksum = createHash('sha256')
  await storage.put(key, validateReviewStream(file, multitrack, version, checksum))
  return checksum.digest('hex')
}

export async function storeAndReadReviewFile(
  storage: Storage,
  key: string,
  file: AsyncIterable<Uint8Array>,
  multitrack: boolean,
  version: Metadata['versions'][number] | undefined,
  upload: boolean,
): Promise<{ checksum: string; bytes: Buffer }> {
  const checksum = createHash('sha256')
  const chunks: Uint8Array[] = []
  let total = 0
  const checked = validateReviewStream(file, multitrack, version, checksum, (chunk) => {
    total += chunk.byteLength
    chunks.push(chunk)
  })
  try {
    if (upload) {
      await storage.put(key, checked)
    } else {
      for await (const _chunk of checked) {
        // Drain to validate size, header and digest while buffering for verification.
      }
    }
    return { checksum: checksum.digest('hex'), bytes: assembleChunks(chunks, total) }
  } catch (error) {
    chunks.length = 0
    throw error
  }
}

export interface StagedFileEntry {
  key: string
  completed?: boolean
  uploadId?: string
  size?: number
  checksum?: string | null
  state?: string
  parts?: Record<string, { etag: string; size: number }>
}

export type StagedFilesMap = Record<string, StagedFileEntry>

export async function cleanupStagedFiles(
  storage: Storage,
  id: string,
  previewCount: number,
  hasDelivery: boolean,
  stagedFiles?: StagedFilesMap | null,
) {
  const prefix = 'reviews/' + id + '/'
  const removals: Promise<unknown>[] = []
  if (stagedFiles && typeof stagedFiles === 'object') {
    for (const entry of Object.values(stagedFiles)) {
      if (entry && typeof entry.key === 'string' && entry.key.startsWith(prefix) && entry.uploadId && !entry.completed) {
        if (storage.abortMultipart) removals.push(storage.abortMultipart(entry.key, entry.uploadId))
      }
    }
  }
  for (let i = 0; i < previewCount; i++) removals.push(storage.remove(prefix + i + '.wav'))
  if (hasDelivery) {
    removals.push(storage.remove(prefix + 'licensed.wav'))
    removals.push(storage.remove(prefix + 'licensed.stpf'))
  }
  return Promise.allSettled(removals)
}

// Keep the digest tombstone for 410. Failed deletes remain eligible on the next pass.
export async function pruneReviews(sql: postgres.Sql, storage: Storage) {
  // Claim expired uploads by updating them first. This serializes against
  // publication, which consumes the staging row inside its SQL transaction.
  const abandoned = await sql`update review_uploads set expires_at=now()
    where id in (select id from review_uploads where expires_at <= now() order by expires_at limit 100)
    returning id,preview_count,has_delivery,staged_files`
  for (const row of abandoned) {
    const results = await cleanupStagedFiles(
      storage,
      row.id,
      row.preview_count,
      row.has_delivery,
      row.staged_files as StagedFilesMap | null | undefined,
    )
    const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (firstRejected) throw firstRejected.reason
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
