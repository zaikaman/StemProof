import { limits } from '../../../packages/protocolLimits.ts'
import { createHash } from 'node:crypto'
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, PutObjectCommand, UploadPartCommand, type S3Client,
} from '@aws-sdk/client-s3'
import type { Storage } from './catalog.ts'

export const MiB = 1024 * 1024
export const previewLimit = 24 * MiB
export const backupLimit = limits.backup
export const deliveryLimit = limits.wav
export const reviewLimit = 240 * MiB
const partSize = 8 * MiB
const limitFor = (key: string) => key.endsWith('/licensed.stpf') ? backupLimit : key.endsWith('/licensed.wav') ? deliveryLimit : previewLimit

// At most one part is in flight. Do not reuse its buffer until the SDK has
// finished sending it (including retries). Only the final part may be short.
async function* parts(source: AsyncIterable<Uint8Array>, limit: number) {
  const buffer = Buffer.allocUnsafe(partSize)
  let used = 0, total = 0
  for await (const chunk of source) {
    total += chunk.byteLength
    if (total > limit) throw Error('Audio object exceeds size limit')
    for (let pos = 0; pos < chunk.length;) {
      const count = Math.min(chunk.length - pos, partSize - used)
      buffer.set(chunk.subarray(pos, pos + count), used)
      pos += count
      used += count
      if (used === partSize) {
        yield buffer
        used = 0
      }
    }
  }
  if (!total) throw Error('Empty audio object')
  if (used) yield buffer.subarray(0, used)
}

export function r2Storage(client: S3Client, Bucket: string): Storage {
  return {
    async get(Key) {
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
      const target = { Key, Bucket, ContentType: Key.endsWith('.stpf') ? 'application/octet-stream' : 'audio/wav' }
      const limit = limitFor(Key)
      if (source instanceof Uint8Array && source.length > 0 && source.length < partSize) {
        await client.send(new PutObjectCommand({ ...target, Body: source, IfNoneMatch: '*',
          ContentMD5: createHash('md5').update(source).digest('base64') }))
        return
      }
      const input = source instanceof Uint8Array ? (async function* () { yield source })() : source
      let UploadId: string | undefined
      const completed: { PartNumber: number; ETag: string }[] = []
      try {
        for await (const Body of parts(input, limit)) {
          const ContentMD5 = createHash('md5').update(Body).digest('base64')
          if (!UploadId && Body.length < partSize) {
            await client.send(new PutObjectCommand({ ...target, Body, ContentMD5, IfNoneMatch: '*' }))
            return
          }
          if (!UploadId) {
            UploadId = (await client.send(new CreateMultipartUploadCommand(target))).UploadId
            if (!UploadId) throw Error('Missing multipart upload ID')
          }
          const PartNumber = completed.length + 1
          const { ETag } = await client.send(new UploadPartCommand({
            Key, Bucket, UploadId, PartNumber, Body, ContentMD5,
          }))
          if (!ETag) throw Error('Missing part receipt')
          completed.push({ PartNumber, ETag })
        }
        await client.send(new CompleteMultipartUploadCommand({
          Key, Bucket, UploadId, MultipartUpload: { Parts: completed }, IfNoneMatch: '*',
        }))
      } catch (error) {
        if (UploadId) {
          await client.send(new AbortMultipartUploadCommand({ Key, Bucket, UploadId }))
            .catch(() => console.error('R2 multipart abort failed. Check incomplete upload lifecycle.'))
        }
        throw error
      }
    },
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Key, Bucket }))
    },
  }
}
