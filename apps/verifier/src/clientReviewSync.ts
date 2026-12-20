import type { ClientSession, Receipt, ReviewDecision } from '@stemproof/ui'

export const REVIEW_REFRESH_INTERVAL_MS = 5000
export const FOCUS_REFRESH_COOLDOWN_MS = 500

export type DecisionRef = {
  key: string
  decisionId?: string
  requestId?: string
  status: ReviewDecision['decision']
  versionId: string | null
  authorName: string | null
  decidedAt: string | null
  note: string | null
}

export type DecisionNotice = {
  kind: 'superseded' | 'updated'
  key: string
  current: DecisionRef
  previous: DecisionRef | null
}

type DecisionEntry = NonNullable<ClientSession['decisions']>[number]

function entryKey(entry: {
  receipt?: { decisionId?: string } | null
  decidedAt: string | null
  status: string
  versionId: string | null
  authorName: string | null
  note: string | null
}) {
  return (
    entry.receipt?.decisionId ??
    [entry.decidedAt ?? '', entry.status, entry.versionId ?? '', entry.authorName ?? '', entry.note ?? ''].join('|')
  )
}

function fromEntry(entry: DecisionEntry): DecisionRef {
  return {
    key: entryKey(entry),
    ...(entry.receipt?.decisionId ? { decisionId: entry.receipt.decisionId } : {}),
    ...(entry.receipt?.event.requestId ? { requestId: entry.receipt.event.requestId } : {}),
    status: entry.status,
    versionId: entry.versionId,
    authorName: entry.authorName,
    decidedAt: entry.decidedAt,
    note: entry.note,
  }
}

export function decisionRefFromReceipt(receipt: Receipt): DecisionRef {
  return {
    key: receipt.decisionId,
    decisionId: receipt.decisionId,
    requestId: receipt.event.requestId,
    status: receipt.event.decision,
    versionId: receipt.event.versionId,
    authorName: receipt.event.authorName,
    decidedAt: receipt.decidedAt,
    note: receipt.event.note,
  }
}

export function latestDecision(session: ClientSession): DecisionRef | undefined {
  const latest = session.decisions?.at(-1)
  if (latest) return fromEntry(latest)
  if (session.status === 'pending' && !session.decidedAt) return undefined
  if (session.status !== 'approved' && session.status !== 'changes_requested') return undefined
  return {
    key: entryKey({
      decidedAt: session.decidedAt,
      status: session.status,
      versionId: session.decisionVersionId,
      authorName: session.decisionAuthor,
      note: session.decisionNote,
    }),
    status: session.status,
    versionId: session.decisionVersionId,
    authorName: session.decisionAuthor,
    decidedAt: session.decidedAt,
    note: session.decisionNote,
  }
}

export function isOwnDecision(decision: DecisionRef, ownIds: ReadonlySet<string>): boolean {
  if (ownIds.has(decision.key)) return true
  if (decision.decisionId && ownIds.has(decision.decisionId)) return true
  if (decision.requestId && ownIds.has(decision.requestId)) return true
  return false
}

export function reconcileDecision({
  previous,
  next,
  ownDecision,
  ownIds,
  dismissedKey,
}: {
  previous?: ClientSession | undefined
  next: ClientSession
  ownDecision: DecisionRef | null
  ownIds: ReadonlySet<string>
  dismissedKey: string | null
}): DecisionNotice | null {
  const nextLatest = latestDecision(next)
  if (!nextLatest || isOwnDecision(nextLatest, ownIds)) return null
  if (dismissedKey === nextLatest.key) return null

  if (ownDecision && ownDecision.key !== nextLatest.key) {
    return {
      kind: 'superseded',
      key: nextLatest.key,
      current: nextLatest,
      previous: ownDecision,
    }
  }

  if (!previous) return null
  const prevLatest = latestDecision(previous)
  if (prevLatest?.key === nextLatest.key) return null

  return {
    kind: 'updated',
    key: nextLatest.key,
    current: nextLatest,
    previous: prevLatest ?? null,
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function formatRefreshTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function formatRefreshDateTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleString()
}
