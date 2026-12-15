import type { Purchase } from '@stemproof/stellar'
import type { Consent } from './exchange'
import type { Quote } from './quote'

export type Round = { digest: string; purchase: Purchase; quotes: Quote[]; consents: (Consent | null)[] }

// Only validated quotes reach this boundary. A replacement changes the
// consent domain for every slot. A journaled purchase is never edited here.
export function revise(round: Round, quotes: Quote[], replace: boolean, locked: boolean) {
  if (locked) throw new Error('Resolve the current attempt before starting a new order.')
  if (quotes.length === 3 && quotes.every((q, i) => q.quoteSignature === round.quotes[i]!.quoteSignature))
    return round
  if (!replace) throw new Error('Confirm quote replacement. All three musicians must sign again.')
  return null
}
