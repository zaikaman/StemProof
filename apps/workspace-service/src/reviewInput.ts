import { withinLimit } from '../../../packages/protocolLimits.ts'
import { z } from 'zod'
import { UploadError } from './reviewUpload.ts'

const text = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^\P{Cc}*$/u)
    .trim()
export const auth = z.object({ wallet: z.string(), nonceId: z.uuid(), signature: z.string() })
export const metadata = auth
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
    briefJson: z.string().refine(value => withinLimit('record', Buffer.byteLength(value))).optional(),
    reviewKitJson: z.string().refine(value => Buffer.byteLength(value) <= 300000).optional(),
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
export const comment = author.extend({
  replyTo: z.uuid().optional(),
  timestampMs: z.int().nonnegative(),
  body: text(1500).min(1),
})
export const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const decision = z.strictObject({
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
export type Metadata = z.infer<typeof metadata>

export function hasLicenseMetadata(m: Omit<Metadata, 'nonceId' | 'signature'>) {
  return Boolean(m.deliverableAllowed && m.orderId && m.orderDigest && m.txHash && m.briefJson && m.reviewKitJson)
}

export function expectedPreviewLength(version: Metadata['versions'][number]) {
  const recipe = Buffer.from(version.recipeHex, 'hex')
  const frames = recipe.readUInt32BE(2)
  if (recipe[0] !== 1 && recipe.length !== 10 + recipe[7]! * 7 + recipe.readUInt16BE(8) * (recipe[0] === 3 ? 22 : 14))
    throw new UploadError('Invalid multitrack preview')
  if (frames / 48000 !== version.durationSeconds)
    throw new UploadError('Invalid preview')
  return 44 + frames * 4
}

// Only accept canonical stereo PCM16. Reject ancillary chunks so an embedded private
// license or source recording cannot accidentally travel with an audition.
export function validatePreview(data: Buffer, length: number, version: Metadata['versions'][number]) {
  const expected = expectedPreviewLength(version)
  if (
    data.length !== 44 ||
    length !== expected ||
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
