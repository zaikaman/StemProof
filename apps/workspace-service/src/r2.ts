import { limits } from '../../../packages/protocolLimits.ts'
import { createHash } from 'node:crypto'
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, PutObjectCommand, UploadPartCommand, type S3Client,
} from '@aws-sdk/client-s3'
import type { Storage } from './catalog.ts'
import { assertIdentityMatch, type EnvironmentIdentity, type IdentityCheckOptions } from './config.ts'

export const BUCKET_IDENTITY_KEY = '_identity/environment.json'

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String(error.name) : ''
  const meta = '$metadata' in error && error.$metadata && typeof error.$metadata === 'object'
    ? error.$metadata as { httpStatusCode?: number }
    : undefined
  return name === 'NoSuchKey' || name === 'NotFound' || meta?.httpStatusCode === 404
}

/**
 * Verifies the private bucket's immutable environment identity marker before
 * reading, writing, seeding, or pruning objects.
 */
export async function verifyBucketIdentity(
  client: S3Client,
  Bucket: string,
  expected: EnvironmentIdentity,
  options: IdentityCheckOptions = {},
): Promise<EnvironmentIdentity> {
  if (Bucket !== expected.bucketLabel) {
    throw Error(`Environment identity mismatch for bucket: expected ${expected.bucketLabel}`)
  }
  try {
    const data = await client.send(new GetObjectCommand({ Key: BUCKET_IDENTITY_KEY, Bucket }))
    if (!data.Body) throw Error('Empty bucket identity marker')
    const raw = await data.Body.transformToString()
    if (raw.length > 4096) throw Error('Oversized bucket identity marker')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    assertIdentityMatch(
      {
        ...(typeof parsed.network === 'string' ? { network: parsed.network } : {}),
        ...(typeof parsed.networkId === 'string' ? { networkId: parsed.networkId } : {}),
        ...(typeof parsed.databaseLabel === 'string' ? { databaseLabel: parsed.databaseLabel } : {}),
        ...(typeof parsed.bucketLabel === 'string' ? { bucketLabel: parsed.bucketLabel } : {}),
      },
      expected,
      'bucket',
    )
    return expected
  } catch (error) {
    if (!isNotFoundError(error)) throw error
    if (!options.initialize) {
      throw Error(`Bucket environment identity marker missing for ${expected.bucketLabel}`)
    }
    const payload = Buffer.from(JSON.stringify(expected), 'utf8')
    await client.send(new PutObjectCommand({
      Key: BUCKET_IDENTITY_KEY,
      Bucket,
      Body: payload,
      ContentType: 'application/json',
      IfNoneMatch: '*',
      ContentMD5: createHash('md5').update(payload).digest('base64'),
    }))
    return verifyBucketIdentity(client, Bucket, expected, { initialize: false })
  }
}

export const MiB = 1024 * 1024
export const previewLimit = 24 * MiB
export const backupLimit = limits.backup
export const deliveryLimit = limits.wav
export const reviewLimit = 240 * MiB
export const reviewPartSize = 8 * MiB
export const minMultipartPartSize = 5 * MiB
const partSize = reviewPartSize
const singlePutLimit = 16 * MiB
const maxPartConcurrency = 4
const contentTypeFor = (key: string) =>
  key.startsWith('zk/') || key.endsWith('.stpf') ? 'application/octet-stream' : 'audio/wav'
const limitFor = (key: string) => {
  if (key.startsWith('zk/')) return limits.zkpf
  if (key.endsWith('/licensed.stpf')) return backupLimit
  return key.endsWith('/licensed.wav') ? deliveryLimit : previewLimit
}

function md5Base64(body: Uint8Array) {
  return createHash('md5').update(body).digest('base64')
}

function isNoSuchUploadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String(error.name) : ''
  const meta = '$metadata' in error && error.$metadata && typeof error.$metadata === 'object'
    ? error.$metadata as { httpStatusCode?: number }
    : undefined
  return name === 'NoSuchUpload' || meta?.httpStatusCode === 404
}

async function abortMultipart(client: S3Client, Bucket: string, Key: string, UploadId: string) {
  await client.send(new AbortMultipartUploadCommand({ Key, Bucket, UploadId }))
    .catch(() => console.error('R2 multipart abort failed. Check incomplete upload lifecycle.'))
}

async function uploadMultipartBuffer(
  client: S3Client,
  Bucket: string,
  Key: string,
  target: { Key: string; Bucket: string; ContentType: string },
  source: Uint8Array,
) {
  const partCount = Math.ceil(source.length / partSize)
  const UploadId = (await client.send(new CreateMultipartUploadCommand(target))).UploadId
  if (!UploadId) throw Error('Missing multipart upload ID')
  const controller = new AbortController()
  const completed: { PartNumber: number; ETag: string }[] = []
  let nextIndex = 0
  let firstError: unknown
  async function worker() {
    while (!firstError) {
      const idx = nextIndex++
      if (idx >= partCount) return
      const start = idx * partSize
      const Body = source.subarray(start, Math.min(source.length, start + partSize))
      const PartNumber = idx + 1
      try {
        const { ETag } = await client.send(
          new UploadPartCommand({ Key, Bucket, UploadId, PartNumber, Body, ContentMD5: md5Base64(Body) }),
          { abortSignal: controller.signal },
        )
        if (!ETag) throw Error('Missing part receipt')
        completed.push({ PartNumber, ETag })
      } catch (error) {
        if (!firstError) {
          firstError = error
          controller.abort()
        }
        return
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(maxPartConcurrency, partCount) }, worker))
    if (firstError) throw firstError
    completed.sort((a, b) => a.PartNumber - b.PartNumber)
    await client.send(new CompleteMultipartUploadCommand({
      Key, Bucket, UploadId, MultipartUpload: { Parts: completed }, IfNoneMatch: '*',
    }))
  } catch (error) {
    await abortMultipart(client, Bucket, Key, UploadId)
    throw error
  }
}

// Pipeline up to maxPartConcurrency independent 8 MiB buffers so client ingress
// overlaps with R2 uploads without ever reusing a buffer while a retry may run.
async function uploadMultipartStream(
  client: S3Client,
  Bucket: string,
  Key: string,
  target: { Key: string; Bucket: string; ContentType: string },
  source: AsyncIterable<Uint8Array>,
  limit: number,
) {
  let UploadId: string | undefined
  const completed: { PartNumber: number; ETag: string }[] = []
  const inFlight = new Map<number, Promise<void>>()
  const controller = new AbortController()
  let firstError: unknown
  let partNumber = 0
  let buffer = Buffer.allocUnsafe(partSize)
  let used = 0
  let total = 0

  function launchPart(Body: Uint8Array, PartNumber: number) {
    const task = (async () => {
      try {
        const { ETag } = await client.send(
          new UploadPartCommand({ Key, Bucket, UploadId, PartNumber, Body, ContentMD5: md5Base64(Body) }),
          { abortSignal: controller.signal },
        )
        if (!ETag) throw Error('Missing part receipt')
        completed.push({ PartNumber, ETag })
      } catch (error) {
        if (!firstError) {
          firstError = error
          controller.abort()
        }
      } finally {
        inFlight.delete(PartNumber)
      }
    })()
    inFlight.set(PartNumber, task)
  }

  async function ensureUploadId() {
    if (!UploadId) {
      UploadId = (await client.send(new CreateMultipartUploadCommand(target))).UploadId
      if (!UploadId) throw Error('Missing multipart upload ID')
    }
  }

  try {
    for await (const chunk of source) {
      if (firstError) throw firstError
      total += chunk.byteLength
      if (total > limit) throw Error('Audio object exceeds size limit')
      for (let pos = 0; pos < chunk.length;) {
        const count = Math.min(chunk.length - pos, partSize - used)
        buffer.set(chunk.subarray(pos, pos + count), used)
        pos += count
        used += count
        if (used === partSize) {
          await ensureUploadId()
          if (inFlight.size >= maxPartConcurrency) await Promise.race(inFlight.values())
          if (firstError) throw firstError
          const part = buffer
          buffer = Buffer.allocUnsafe(partSize)
          used = 0
          launchPart(part, ++partNumber)
        }
      }
    }
    if (!total) throw Error('Empty audio object')
    if (firstError) throw firstError
    if (!UploadId) {
      const Body = buffer.subarray(0, used)
      await client.send(new PutObjectCommand({ ...target, Body, ContentMD5: md5Base64(Body), IfNoneMatch: '*' }))
      return
    }
    if (used) {
      if (inFlight.size >= maxPartConcurrency) await Promise.race(inFlight.values())
      if (firstError) throw firstError
      launchPart(buffer.subarray(0, used), ++partNumber)
    }
    await Promise.all(inFlight.values())
    if (firstError) throw firstError
    completed.sort((a, b) => a.PartNumber - b.PartNumber)
    await client.send(new CompleteMultipartUploadCommand({
      Key, Bucket, UploadId, MultipartUpload: { Parts: completed }, IfNoneMatch: '*',
    }))
  } catch (error) {
    controller.abort()
    if (inFlight.size) await Promise.allSettled(inFlight.values())
    if (UploadId) await abortMultipart(client, Bucket, Key, UploadId)
    throw error
  }
}

export function r2Storage(
  client: S3Client,
  Bucket: string,
  identity?: EnvironmentIdentity,
): Storage {
  let verified = false
  async function ensureIdentity() {
    if (!identity || verified) return
    await verifyBucketIdentity(client, Bucket, identity)
    verified = true
  }
  return {
    async get(Key) {
      await ensureIdentity()
      const data = await client.send(new GetObjectCommand({ Key, Bucket }))
      if (!data.Body || !data.ContentLength || data.ContentLength > limitFor(Key)) {
        if (data.Body && 'destroy' in data.Body) data.Body.destroy()
        throw Error('Invalid audio object')
      }
      const bytes = await data.Body.transformToByteArray()
      if (bytes.length !== data.ContentLength) throw Error('Truncated audio object')
      return bytes
    },
    async put(Key, source) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot overwrite bucket identity marker')
      const target = { Key, Bucket, ContentType: contentTypeFor(Key) }
      const limit = limitFor(Key)
      if (source instanceof Uint8Array) {
        if (!source.length) throw Error('Empty audio object')
        if (source.length > limit) throw Error('Audio object exceeds size limit')
        if (source.length <= singlePutLimit) {
          await client.send(new PutObjectCommand({ ...target, Body: source, IfNoneMatch: '*',
            ContentMD5: md5Base64(source) }))
          return
        }
        await uploadMultipartBuffer(client, Bucket, Key, target, source)
        return
      }
      await uploadMultipartStream(client, Bucket, Key, target, source, limit)
    },
    async remove(Key) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot remove bucket identity marker')
      await client.send(new DeleteObjectCommand({ Key, Bucket }))
    },
    async createMultipart(Key) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot overwrite bucket identity marker')
      const { UploadId } = await client.send(
        new CreateMultipartUploadCommand({ Key, Bucket, ContentType: contentTypeFor(Key) }),
      )
      if (!UploadId) throw Error('Missing multipart upload ID')
      return UploadId
    },
    async uploadPart(Key, UploadId, PartNumber, Body) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot overwrite bucket identity marker')
      if (!Body.length || Body.length > reviewPartSize) throw Error('Invalid multipart part size')
      const { ETag } = await client.send(
        new UploadPartCommand({ Key, Bucket, UploadId, PartNumber, Body, ContentMD5: md5Base64(Body) }),
      )
      if (!ETag) throw Error('Missing part receipt')
      return ETag
    },
    async completeMultipart(Key, UploadId, parts) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot overwrite bucket identity marker')
      const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber)
      await client.send(new CompleteMultipartUploadCommand({
        Key,
        Bucket,
        UploadId,
        MultipartUpload: {
          Parts: sorted.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
        },
        IfNoneMatch: '*',
      }))
    },
    async abortMultipart(Key, UploadId) {
      await ensureIdentity()
      if (Key === BUCKET_IDENTITY_KEY) throw Error('Cannot overwrite bucket identity marker')
      try {
        await client.send(new AbortMultipartUploadCommand({ Key, Bucket, UploadId }))
      } catch (error) {
        if (!isNoSuchUploadError(error)) throw error
      }
    },
  }
}
