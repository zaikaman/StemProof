export type ReviewComment = {
  replyTo?: string | null
  resolved?: boolean
  id: string
  versionId: string
  timestampMs: number
  authorName: string
  body: string
  createdAt: string
}
export type ReviewDecision = {
  versionId: string
  authorName: string
  decision: 'approved' | 'changes_requested'
  note?: string
}
import type { Receipt, Signed } from './receipt'
export * from './receipt'
export type Feedback = {
  editionDigest?: string | null
  reviewId?: string
  previewAllowed?: boolean
  campaignId?: string | null
  projectTitle: string
  campaignLabel: string
  expiresAt: string
  status: 'pending' | ReviewDecision['decision']
  decidedAt: string | null
  decisionVersionId: string | null
  decisionAuthor: string | null
  decisionNote: string | null
  deliveryVersionId: string | null
  versions: {
    previewHash?: string
    sourceProject?: string | null
    sourceVersion?: string | null
    draftDigest?: string | null
    id: string
    label: string
    notes: string
    durationSeconds: number
    versionNumber: number
  }[]
  decisions?: {
    receipt?: Receipt | null
    status: ReviewDecision['decision']
    versionId: string | null
    decidedAt: string
    authorName: string
    note: string
    previewHash: string | null
  }[]
  comments: ReviewComment[]
  commentCount: number
}
export type ProducerReview = Feedback & {
  deliverableAllowed?: boolean
  txHash?: string | null
  id: string
  revoked: boolean
  lastExpiredAccess?: string | null
}
export type ClientSession = Feedback & {
  multitrack?: boolean
  deliverableAllowed: boolean
  orderDigest: string | null
  txHash: string | null
  briefJson: string | null
  reviewKitJson: string | null
}
export type ReviewLink = { previewAllowed?:boolean; id: string; token: string; expiresAt: string }
export const reviewStatus = {
  pending: 'Awaiting decision',
  approved: 'Approved',
  changes_requested: 'Changes requested',
}

export class Unavailable extends Error {}
export async function reviewRequest(
  token: string,
  path = '',
  data?: unknown,
  options?: { signal?: AbortSignal },
) {
  if (!/^[\w-]{43}$/.test(token)) throw new Unavailable()
  const response = await fetch('/api/v2/reviews/' + token + path, {
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
    ...(options?.signal ? { signal: options.signal } : {}),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  if ([404, 410].includes(response.status)) throw new Unavailable()
  if (!response.ok)
    throw Error(
      response.status === 400
        ? 'Check your name and message. Use a single line without control characters.'
        : 'Could not reach the review. Please retry.',
    )
  return response
}
export async function fetchReview(token: string, options?: { signal?: AbortSignal }): Promise<ClientSession> {
  return (await reviewRequest(token, '', undefined, options)).json()
}
export async function postComment(
  token: string,
  data: Omit<ReviewComment, 'id' | 'createdAt'>,
): Promise<ReviewComment> {
  return (await reviewRequest(token, '/comments', data)).json()
}
export async function submitDecision(token: string, data: Signed): Promise<Receipt> {
  return (await reviewRequest(token, '/decision', data)).json()
}
