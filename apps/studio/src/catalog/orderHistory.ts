import type { Saved } from './arrangement'

export function formatCredits(artists: string[] | undefined, titles: string[] | undefined, count: number): string {
  if (titles?.length) {
    return titles
      .map((title, i) => [title, artists?.[i]].filter(Boolean).join(' · '))
      .join(', ')
  }
  if (!artists?.length) return count === 1 ? '1 recording' : count + ' recordings'
  const counts = new Map<string, number>()
  for (const name of artists) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ')
}

export function orderWindow(s: Saved): { from: number; until: number } | undefined {
  const terms = s.order.privateTerms
  if (!terms.length) return undefined
  const from = Math.max(...terms.map((t) => Number(t.validFrom)))
  const until = Math.min(...terms.map((t) => Number(t.validUntil)))
  if (!Number.isFinite(from) || !Number.isFinite(until)) return undefined
  return { from, until }
}

export function pendingStageLabel(s: Saved): string {
  if (s.submissionStage === 'reserved' || s.submissionStage === 'registered') {
    return 'Stopped before wallet signing'
  }
  if (s.submissionStage === 'signing') {
    return 'Locked · Wallet signature requested'
  }
  if (s.submissionStage === 'send_started') {
    return Number.isFinite(s.expires) && Date.now() / 1000 >= s.expires
      ? 'Locked · Checking ledger after window'
      : 'Locked · Waiting for confirmation'
  }
  return 'Locked · Reconcile before paying again'
}

export function orderStatus(s: Saved): { tone: 'pass' | 'warn' | 'fail'; label: string } {
  if (s.state === 'failed') return { tone: 'fail', label: 'Payment failed' }
  if (s.state === 'pending') return { tone: 'warn', label: 'Check payment status' }
  if (s.proof) return { tone: 'pass', label: 'Delivery ready' }
  return { tone: 'warn', label: 'Payment confirmed · Evidence or delivery pending' }
}
