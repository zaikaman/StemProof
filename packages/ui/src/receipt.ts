export type Subject = {
  reviewId: string
  versionId: string
  versionNumber: number
  label: string
  previewHash: string
  campaignLabel: string
  campaignId: string | null
  editionDigest: string | null
  orderDigest: string | null
}
export type Event = Subject & {
  requestId: string
  authorName: string
  note: string
  decision: 'approved' | 'changes_requested'
  browserKey: string
}
export type Signed = { event: Event; browserSignature: string }
export type Receipt = Signed & {
  schema: 'stemproof/decision/1'
  decisionId: string
  decidedAt: string
  keyId: string
  serviceSignature: string
}
export function eventFields(e: Event) {
  return [
    'stemproof/event/1',
    e.reviewId,
    e.versionId,
    e.versionNumber,
    e.label,
    e.previewHash,
    e.campaignLabel,
    e.campaignId,
    e.orderDigest,
    e.editionDigest,
    e.requestId,
    e.authorName,
    e.note,
    e.decision,
    e.browserKey,
  ]
}
export function receiptFields(r: Omit<Receipt, 'serviceSignature'>) {
  return [r.schema, eventFields(r.event), r.browserSignature, r.decisionId, r.decidedAt, r.keyId]
}
export const encodeFields = (fields: unknown[]) => new TextEncoder().encode(JSON.stringify(fields))
export const asHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
export async function signDecision(input: Omit<Event, 'requestId' | 'browserKey'>): Promise<Signed> {
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair
  const event = {
    ...input,
    requestId: crypto.randomUUID(),
    browserKey: asHex(await crypto.subtle.exportKey('raw', pair.publicKey)),
  }
  return {
    event,
    browserSignature: asHex(await crypto.subtle.sign('Ed25519', pair.privateKey, encodeFields(eventFields(event)))),
  }
}

export function subject(
  review: {
    editionDigest?: string | null
    reviewId?: string
    campaignLabel: string
    campaignId?: string | null
    deliveryVersionId: string | null
    orderDigest: string | null
  },
  version: { id: string; previewHash?: string; label: string; versionNumber: number },
): Subject {
  if (!review.reviewId || !version.previewHash) throw Error('Reload this review before signing.')
  const licensed = review.deliveryVersionId === version.id
  return {
    reviewId: review.reviewId,
    versionId: version.id,
    versionNumber: version.versionNumber,
    label: version.label,
    previewHash: version.previewHash,
    editionDigest: licensed ? (review.editionDigest ?? null) : null,
    campaignLabel: review.campaignLabel,
    campaignId: licensed ? (review.campaignId ?? null) : null,
    orderDigest: licensed ? review.orderDigest : null,
  }
}
