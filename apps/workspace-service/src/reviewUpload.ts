import Busboy from 'busboy'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { backupLimit, MiB, reviewLimit } from './r2.ts'

export class UploadError extends Error {
  readonly status: 400 | 403 | 413
  constructor(message: string, status: 400 | 403 | 413 = 400) {
    super(message)
    this.status = status
  }
}

// Metadata must come first. Queue work in wire order so even files that fit
// in a single network chunk cannot race authorization or rollback.
export async function receiveReview(
  request: Request,
  authorize: (json: string) => Promise<void>,
  store: (name: string, file: AsyncIterable<Uint8Array>) => Promise<void>,
) {
  const invalid = new UploadError('Invalid review upload')
  const tooLarge = new UploadError('Review exceeds 240 MiB', 413)
  if (Number(request.headers.get('content-length')) > reviewLimit) throw tooLarge
  const type = request.headers.get('content-type')
  if (!request.body || !type || !/^multipart\/form-data;/i.test(type)) throw invalid
  let parser: ReturnType<typeof Busboy>
  try {
    parser = Busboy({
      headers: { 'content-type': type },
      limits: { fields: 1, files: 7, fieldSize: MiB, fileSize: backupLimit + 1 },
    })
  } catch { throw invalid }

  let gotMetadata = false
  let pending = Promise.resolve()
  let failure: unknown
  function fail(error: unknown) {
    failure ??= error
    parser.destroy(invalid)
  }
  function enqueue(task: () => Promise<void>) {
    pending = pending.then(async () => {
      if (!failure) await task()
    }).catch(fail)
  }
  parser.on('field', (name, value, info) => {
    if (name !== 'metadata' || info.valueTruncated || gotMetadata) return fail(invalid)
    gotMetadata = true
    enqueue(() => authorize(value))
  })
  parser.on('file', (name, stream) => {
    stream.on('error', () => fail(invalid))
    stream.on('limit', () => fail(new UploadError('File exceeds ' + backupLimit + ' bytes', 413)))
    if (!gotMetadata) {
      stream.resume()
      return fail(invalid)
    }
    enqueue(() => store(name, stream))
  })
  parser.on('filesLimit', () => fail(invalid))
  parser.on('fieldsLimit', () => fail(invalid))
  const source = Readable.fromWeb(request.body as import('node:stream/web').ReadableStream<Uint8Array>)
  try {
    await pipeline(source, async function* (chunks) {
      let total = 0
      for await (const chunk of chunks) {
        total += chunk.length
        if (total > reviewLimit) throw tooLarge
        yield chunk
      }
    }, parser, { signal: request.signal })
  } catch (error) {
    failure ??= error instanceof UploadError ? error : invalid
  }
  await pending
  if (failure) throw failure
  if (!gotMetadata) throw invalid
}
