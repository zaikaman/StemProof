import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type postgres from 'postgres'
import { z } from 'zod'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import type { Storage } from './catalog.ts'
import { backupLimit, deliveryLimit, MiB, minMultipartPartSize, previewLimit, reviewPartSize } from './r2.ts'
import { licensed } from './reviewEvidence.ts'
import { auth, expectedPreviewLength, hasLicenseMetadata, metadata, validatePreview, type Metadata } from './reviewInput.ts'
import { hash, publishStagedReview, type StagedVersion, type VerifiedDelivery } from './reviewRepository.ts'
import { cleanupStagedFiles, validateReviewStream, type StagedFileEntry, type StagedFilesMap } from './reviewStorage.ts'
import { UploadError } from './reviewUpload.ts'

type StagedMetadata = Omit<Metadata, 'nonceId' | 'signature'>
type UploadRow = {
  id: string
  preview_count: number
  has_delivery: boolean
  upload_token_digest: string | null
  metadata_json: StagedMetadata | null
  staged_files: StagedFilesMap | null
  expires_at: Date | string
}

const maxMultipartParts = 100
const uuidParam = z.uuid()
const controlLimit = bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: 'Payload too large' }, 413) })
const initLimit = bodyLimit({ maxSize: 2 * MiB, onError: (c) => c.json({ error: 'Metadata too large' }, 413) })

function supportsMultipart(storage: Storage): storage is Required<Storage> {
  return Boolean(storage.createMultipart && storage.uploadPart && storage.completeMultipart && storage.abortMultipart)
}

function verifyBearer(header: string | undefined, expectedDigest: string | null) {
  if (!header || !expectedDigest || !/^[a-f0-9]{64}$/.test(expectedDigest)) return false
  const match = /^Bearer ([\w-]{43})$/.exec(header)
  if (!match) return false
  return timingSafeEqual(Buffer.from(hash(match[1]!), 'hex'), Buffer.from(expectedDigest, 'hex'))
}

function resolveSlot(m: StagedMetadata, id: string, slot: string) {
  if (slot === 'deliverable') {
    if (!m.deliverableAllowed) return null
    const key = 'reviews/' + id + (m.multitrack ? '/licensed.stpf' : '/licensed.wav')
    return {
      isDelivery: true,
      index: -1,
      version: undefined,
      key,
      maxBytes: m.multitrack ? backupLimit : deliveryLimit,
    }
  }
  const match = /^v([0-5])$/.exec(slot)
  if (!match) return null
  const index = Number(match[1])
  const version = m.versions[index]
  if (!version) return null
  return {
    isDelivery: false,
    index,
    version,
    key: 'reviews/' + id + '/' + index + '.wav',
    maxBytes: previewLimit,
  }
}

function parseContentLength(header: string | undefined): number | null {
  if (header === undefined) return null
  if (!/^\d+$/.test(header)) return NaN
  const value = Number(header)
  return Number.isSafeInteger(value) ? value : NaN
}

async function readBounded(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new UploadError('Review part too large', 413)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (!total) throw new UploadError('Empty upload part')
  return chunks.length === 1 ? Buffer.from(chunks[0]!) : Buffer.concat(chunks, total)
}

async function* streamFromReadable(
  stream: ReadableStream<Uint8Array>,
  onBytes: (n: number) => void,
): AsyncIterable<Uint8Array> {
  const reader = stream.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      onBytes(value.byteLength)
      yield value
    }
  } finally {
    reader.releaseLock()
  }
}

async function discardUpload(sql: postgres.Sql, storage: Storage, id: string) {
  const [pending] = await sql<{
    id: string
    preview_count: number
    has_delivery: boolean
    staged_files: StagedFilesMap | null
  }[]>`update review_uploads set expires_at=now() where id=${id} returning id, preview_count, has_delivery, staged_files`
  if (!pending) return
  const results = await cleanupStagedFiles(
    storage,
    pending.id,
    pending.preview_count,
    pending.has_delivery,
    pending.staged_files,
  )
  if (results.every((r) => r.status === 'fulfilled')) {
    await sql`delete from review_uploads where id=${id}`
  }
}

function expectedSlots(m: StagedMetadata) {
  const slots = m.versions.map((_, i) => 'v' + i)
  if (m.deliverableAllowed) slots.push('deliverable')
  return slots
}

function parseJsonObject(raw: unknown): StagedMetadata | null {
  return raw && typeof raw === 'object' ? (raw as StagedMetadata) : null
}

function isUploadError(error: unknown): error is UploadError {
  return error instanceof UploadError
}

export function reviewStaging(sql: postgres.Sql, storage: Storage, scope: ChallengeScope) {
  const app = new Hono()

  async function loadAuthorizedSession(idParam: string, authHeader: string | undefined) {
    const parsedId = uuidParam.safeParse(idParam)
    if (!parsedId.success) return { error: 404 as const }
    const [row] = await sql<UploadRow[]>`
      select id, preview_count, has_delivery, upload_token_digest, metadata_json, staged_files, expires_at
      from review_uploads
      where id=${parsedId.data} and expires_at>now() and metadata_json is not null
    `
    if (!row) return { error: 410 as const }
    if (!verifyBearer(authHeader, row.upload_token_digest)) return { error: 403 as const }
    const m = parseJsonObject(row.metadata_json)
    if (!m) return { error: 410 as const }
    return { row, m }
  }

  app.post('/', initLimit, async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid metadata' }, 400)
    }
    const parsed = metadata.safeParse(raw)
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400)
    const full = parsed.data
    const id = randomUUID()
    const uploadToken = randomBytes(32).toString('base64url')
    const { nonceId: _n, signature: _s, ...storedMeta } = full
    const result = await sql.begin(async (tx) => {
      if (!(await consumeVerifiedNonce(tx, { ...auth.parse(full), action: 'create_review', resourceId: full.wallet }, scope)))
        return { ok: false as const, status: 403 as const, error: 'Unauthorized' }
      if (full.deliverableAllowed) {
        if (!hasLicenseMetadata(full)) {
          return { ok: false as const, status: 403 as const, error: 'Invalid licensed delivery' }
        }
        const [order] = await tx<{ ledger: number }[]>`
          select ledger from license_orders where payer_wallet=${full.wallet}
            and order_id=${full.orderId!} and order_digest=${full.orderDigest!} and tx_hash=${full.txHash!}
        `
        if (!order) {
          return { ok: false as const, status: 403 as const, error: 'Invalid licensed delivery' }
        }
      }
      const [inserted] = await tx<{ expires_at: Date | string }[]>`
        insert into review_uploads(id, preview_count, has_delivery, upload_token_digest, metadata_json, staged_files)
        values(${id}, ${full.versions.length}, ${full.deliverableAllowed}, ${hash(uploadToken)}, ${JSON.stringify(storedMeta)}::text::jsonb, '{}'::jsonb)
        returning expires_at
      `
      return { ok: true as const, expiresAt: new Date(inserted!.expires_at).toISOString() }
    })
    if (!result.ok) return c.json({ error: result.error }, result.status)
    return c.json(
      {
        uploadId: id,
        uploadToken,
        partSize: reviewPartSize,
        multipart: supportsMultipart(storage),
        expiresAt: result.expiresAt,
      },
      201,
    )
  })

  app.put('/:id/files/:slot', async (c) => {
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    const { row, m } = session
    const slot = c.req.param('slot')
    const spec = resolveSlot(m, row.id, slot)
    if (!spec) return c.json({ error: 'Unexpected review file' }, 400)

    const contentLength = parseContentLength(c.req.header('content-length'))
    if (contentLength !== null && (Number.isNaN(contentLength) || contentLength <= 44))
      return c.json({ error: 'Invalid upload size' }, 400)
    if (contentLength !== null && contentLength > spec.maxBytes)
      return c.json({ error: 'Review file too large' }, 413)
    if (!c.req.raw.body) return c.json({ error: 'Missing upload body' }, 400)

    const initial: StagedFileEntry = { key: spec.key, completed: false, state: 'uploading' }
    const claimed = await sql<{ id: string }[]>`
      update review_uploads
      set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}]::text[], ${JSON.stringify(initial)}::text::jsonb, true)
      where id=${row.id} and expires_at>now() and not (coalesce(staged_files, '{}'::jsonb) ? ${slot})
      returning id
    `
    if (!claimed.length) return c.json({ error: 'File slot unavailable' }, 409)

    let size = 0
    const checksumHash = createHash('sha256')
    try {
      const checked = validateReviewStream(
        streamFromReadable(c.req.raw.body, (n) => { size += n }),
        m.multitrack,
        spec.version,
        checksumHash,
      )
      await storage.put(spec.key, checked)
      const checksum = checksumHash.digest('hex')
      const done: StagedFileEntry = { key: spec.key, size, checksum, completed: true }
      const saved = await sql<{ id: string }[]>`
        update review_uploads
        set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}]::text[], ${JSON.stringify(done)}::text::jsonb, true)
        where id=${row.id} and expires_at>now() and coalesce(staged_files->${slot}->>'completed', 'false') = 'false'
        returning id
      `
      if (!saved.length) {
        await storage.remove(spec.key).catch(() => {})
        return c.json({ error: 'Unavailable' }, 410)
      }
      return c.json({ slot, size, checksum })
    } catch (error) {
      await storage.remove(spec.key).catch(() => {})
      await sql`
        update review_uploads
        set staged_files = coalesce(staged_files, '{}'::jsonb) - ${slot}
        where id=${row.id} and coalesce(staged_files->${slot}->>'completed', 'false') = 'false'
      `.catch(() => {})
      if (isUploadError(error)) return c.json({ error: error.message }, error.status)
      throw error
    }
  })

  app.post('/:id/files/:slot/multipart', controlLimit, async (c) => {
    if (!supportsMultipart(storage)) return c.json({ error: 'Multipart upload unavailable' }, 400)
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    const { row, m } = session
    const slot = c.req.param('slot')
    const spec = resolveSlot(m, row.id, slot)
    if (!spec) return c.json({ error: 'Unexpected review file' }, 400)

    const initial: StagedFileEntry = { key: spec.key, completed: false, state: 'initializing', parts: {} }
    const claimed = await sql<{ id: string }[]>`
      update review_uploads
      set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}]::text[], ${JSON.stringify(initial)}::text::jsonb, true)
      where id=${row.id} and expires_at>now() and not (coalesce(staged_files, '{}'::jsonb) ? ${slot})
      returning id
    `
    if (!claimed.length) return c.json({ error: 'File slot unavailable' }, 409)

    let uploadId: string | undefined
    try {
      uploadId = await storage.createMultipart(spec.key)
      const entry: StagedFileEntry = { key: spec.key, uploadId, completed: false, state: 'uploading', parts: {} }
      const saved = await sql<{ id: string }[]>`
        update review_uploads
        set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}]::text[], ${JSON.stringify(entry)}::text::jsonb, true)
        where id=${row.id} and expires_at>now() and staged_files->${slot}->>'state' = 'initializing'
        returning id
      `
      if (!saved.length) {
        await storage.abortMultipart(spec.key, uploadId).catch(() => {})
        return c.json({ error: 'Unavailable' }, 410)
      }
      return c.json({ slot, partSize: reviewPartSize }, 201)
    } catch (error) {
      if (uploadId) await storage.abortMultipart(spec.key, uploadId).catch(() => {})
      await sql`
        update review_uploads
        set staged_files = coalesce(staged_files, '{}'::jsonb) - ${slot}
        where id=${row.id} and staged_files->${slot}->>'state' = 'initializing'
      `.catch(() => {})
      throw error
    }
  })

  app.put('/:id/files/:slot/parts/:partNumber', async (c) => {
    if (!supportsMultipart(storage)) return c.json({ error: 'Multipart upload unavailable' }, 400)
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    const { row, m } = session
    const slot = c.req.param('slot')
    const spec = resolveSlot(m, row.id, slot)
    if (!spec) return c.json({ error: 'Unexpected review file' }, 400)

    const partRaw = c.req.param('partNumber')
    if (!/^[1-9]\d{0,2}$/.test(partRaw)) return c.json({ error: 'Invalid part number' }, 400)
    const partNumber = Number(partRaw)
    if (partNumber < 1 || partNumber > maxMultipartParts) return c.json({ error: 'Invalid part number' }, 400)

    const entry = row.staged_files?.[slot]
    if (!entry || entry.completed || !entry.uploadId || entry.state !== 'uploading')
      return c.json({ error: 'Multipart upload unavailable' }, 409)

    const contentLength = parseContentLength(c.req.header('content-length'))
    if (contentLength !== null && (Number.isNaN(contentLength) || contentLength <= 0))
      return c.json({ error: 'Invalid part size' }, 400)
    if (contentLength !== null && contentLength > reviewPartSize)
      return c.json({ error: 'Review part too large' }, 413)
    if (!c.req.raw.body) return c.json({ error: 'Missing upload body' }, 400)

    let bytes: Buffer
    try {
      bytes = await readBounded(c.req.raw.body, reviewPartSize)
      if (!spec.isDelivery && partNumber === 1) {
        if (bytes.length < 44) throw new UploadError('Empty recording')
        validatePreview(bytes.subarray(0, 44), expectedPreviewLength(spec.version!), spec.version!)
      }
    } catch (error) {
      if (isUploadError(error)) return c.json({ error: error.message }, error.status)
      throw error
    }

    const etag = await storage.uploadPart(spec.key, entry.uploadId, partNumber, bytes)
    const recorded = await sql.begin(async (tx) => {
      const [current] = await tx<{ staged_files: StagedFilesMap | null }[]>`
        select staged_files from review_uploads
        where id=${row.id} and expires_at>now() for update
      `
      if (!current) return { status: 410 as const }
      const live = current.staged_files?.[slot]
      if (!live || live.completed || live.uploadId !== entry.uploadId || live.state !== 'uploading')
        return { status: 409 as const }
      await tx`
        update review_uploads
        set staged_files = jsonb_set(
          coalesce(staged_files, '{}'::jsonb),
          array[${slot}, 'parts', ${String(partNumber)}]::text[],
          ${JSON.stringify({ etag, size: bytes.length })}::text::jsonb,
          true
        )
        where id=${row.id}
      `
      return { status: 200 as const }
    })
    if (recorded.status !== 200) return c.json({ error: 'Unavailable' }, recorded.status)
    return c.json({ partNumber, size: bytes.length })
  })

  app.post('/:id/files/:slot/complete', controlLimit, async (c) => {
    if (!supportsMultipart(storage)) return c.json({ error: 'Multipart upload unavailable' }, 400)
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    const { row, m } = session
    const slot = c.req.param('slot')
    const spec = resolveSlot(m, row.id, slot)
    if (!spec) return c.json({ error: 'Unexpected review file' }, 400)

    const prepared = await sql.begin(async (tx) => {
      const [current] = await tx<{ staged_files: StagedFilesMap | null }[]>`
        select staged_files from review_uploads
        where id=${row.id} and expires_at>now() for update
      `
      if (!current) return { ok: false as const, status: 410 as const, error: 'Unavailable' }
      const entry = current.staged_files?.[slot]
      if (!entry || entry.completed || !entry.uploadId || entry.state !== 'uploading')
        return { ok: false as const, status: 409 as const, error: 'Multipart upload unavailable' }
      const partEntries = Object.entries(entry.parts ?? {})
        .map(([k, v]) => ({ partNumber: Number(k), etag: v.etag, size: v.size }))
        .sort((a, b) => a.partNumber - b.partNumber)
      if (!partEntries.length)
        return { ok: false as const, status: 400 as const, error: 'Missing upload parts' }
      let total = 0
      for (let i = 0; i < partEntries.length; i++) {
        const part = partEntries[i]!
        if (part.partNumber !== i + 1)
          return { ok: false as const, status: 400 as const, error: 'Missing upload part' }
        if (i < partEntries.length - 1 && part.size < minMultipartPartSize)
          return { ok: false as const, status: 400 as const, error: 'Upload part below minimum size' }
        total += part.size
      }
      if (total > spec.maxBytes)
        return { ok: false as const, status: 413 as const, error: 'Review file too large' }
      if (spec.isDelivery) {
        if (total <= 44) return { ok: false as const, status: 400 as const, error: 'Empty recording' }
      } else {
        try {
          if (total !== expectedPreviewLength(spec.version!))
            return { ok: false as const, status: 400 as const, error: 'Invalid preview' }
        } catch (error) {
          return {
            ok: false as const,
            status: (isUploadError(error) ? error.status : 400) as 400 | 403 | 413,
            error: isUploadError(error) ? error.message : 'Invalid preview',
          }
        }
      }
      await tx`
        update review_uploads
        set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}, 'state']::text[], '"completing"'::jsonb, true)
        where id=${row.id}
      `
      return { ok: true as const, uploadId: entry.uploadId, parts: partEntries, total }
    })
    if (!prepared.ok) return c.json({ error: prepared.error }, prepared.status)

    try {
      await storage.completeMultipart(
        spec.key,
        prepared.uploadId,
        prepared.parts.map(({ partNumber, etag }) => ({ partNumber, etag })),
      )
    } catch (error) {
      await sql`
        update review_uploads
        set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}, 'state']::text[], '"uploading"'::jsonb, true)
        where id=${row.id} and staged_files->${slot}->>'uploadId' = ${prepared.uploadId}
          and staged_files->${slot}->>'state' = 'completing'
      `.catch(() => {})
      throw error
    }

    const done: StagedFileEntry = { key: spec.key, size: prepared.total, checksum: null, completed: true }
    const saved = await sql<{ id: string }[]>`
      update review_uploads
      set staged_files = jsonb_set(coalesce(staged_files, '{}'::jsonb), array[${slot}]::text[], ${JSON.stringify(done)}::text::jsonb, true)
      where id=${row.id} and expires_at>now() and staged_files->${slot}->>'uploadId' = ${prepared.uploadId}
      returning id
    `
    if (!saved.length) {
      await storage.remove(spec.key).catch(() => {})
      return c.json({ error: 'Unavailable' }, 410)
    }
    return c.json({ slot, size: prepared.total })
  })

  app.post('/:id/commit', controlLimit, async (c) => {
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    const { row, m } = session
    const staged = row.staged_files ?? {}
    for (const slot of expectedSlots(m)) {
      const entry = staged[slot]
      if (!entry?.completed || entry.state === 'initializing' || entry.state === 'completing') {
        return c.json({ error: 'Missing review file' }, 400)
      }
    }

    try {
      const fetchKeys = new Set<string>()
      const deliverySpec = m.deliverableAllowed ? resolveSlot(m, row.id, 'deliverable')! : null
      if (deliverySpec) fetchKeys.add(deliverySpec.key)
      if (m.multitrack && m.deliverableAllowed) fetchKeys.add(resolveSlot(m, row.id, 'v0')!.key)
      for (let i = 0; i < m.versions.length; i++) {
        const entry = staged['v' + i]!
        if (!entry.checksum) fetchKeys.add(entry.key)
      }

      const fetched = new Map<string, Uint8Array>()
      await Promise.all(
        [...fetchKeys].map(async (key) => {
          fetched.set(key, await storage.get(key))
        }),
      )

      const items: StagedVersion[] = m.versions.map((version, i) => {
        const entry = staged['v' + i]!
        const bytes = fetched.get(entry.key)
        let checksum = entry.checksum ?? null
        if (bytes) {
          if (entry.size !== undefined && bytes.byteLength !== entry.size) throw Error('Stored preview size mismatch')
          const actual = hash(bytes)
          if (checksum && actual !== checksum) throw Error('Stored preview mismatch')
          checksum = actual
        }
        if (!checksum) throw Error('Missing preview checksum')
        return { ...version, id: randomUUID(), key: entry.key, checksum }
      })

      let deliveryHash: string | undefined
      let verified: VerifiedDelivery | undefined
      if (deliverySpec) {
        const entry = staged.deliverable!
        const deliveryBytes = fetched.get(deliverySpec.key)!
        if (entry.size !== undefined && deliveryBytes.byteLength !== entry.size)
          throw Error('Stored delivery size mismatch')
        deliveryHash = hash(deliveryBytes)
        if (entry.checksum && entry.checksum !== deliveryHash) throw Error('Stored delivery mismatch')
        const masterBytes = m.multitrack ? fetched.get(items[0]!.key) : undefined
        verified = await licensed(sql, m, deliveryBytes, masterBytes)
        if (!verified) throw new UploadError('Invalid licensed delivery', 403)
      }

      const token = randomBytes(32).toString('base64url')
      const expiresAt = await publishStagedReview(sql, storage, row.id, token, m, items, deliveryHash, verified)
      return c.json({ id: row.id, token, expiresAt, previewAllowed: Boolean(m.previewAllowed) }, 201)
    } catch (error) {
      await discardUpload(sql, storage, row.id).catch(() => {})
      if (isUploadError(error)) return c.json({ error: error.message }, error.status)
      throw error
    }
  })

  app.delete('/:id', controlLimit, async (c) => {
    const session = await loadAuthorizedSession(c.req.param('id'), c.req.header('authorization'))
    if ('error' in session) return c.json({ error: 'Unavailable' }, session.error)
    await discardUpload(sql, storage, session.row.id)
    return c.body(null, 204)
  })

  return app
}
