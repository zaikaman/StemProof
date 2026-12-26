import type { ProducerReview } from '@stemproof/ui'
import type { Saved } from '../catalog/arrangement'
import type { Brief, BriefIds } from '../catalog/brief'
import { deliveryDecision } from '../catalog/latestDecision'
import type { Stored } from '../timeline/projects'
import type { Plan } from './campaignStore'
import { licenseStatus } from './store'

export const keyOf = (b: BriefIds) => b.campaignId + '-' + b.recipientId
export type Campaign = {
  id: string
  brief: Brief
  plan?: Plan
  mixes: Stored[]
  orders: Saved[]
  accounts?: { contractId: string; spent: string; budgetCap: string; budgetCheckedAt?: number }[]
}

export function groupCampaigns(plans: Plan[], mixes: Stored[], orders: Saved[]) {
  const groups = new Map<string, Campaign>()
  function group(brief: Brief) {
    const id = keyOf(brief)
    if (!groups.has(id)) groups.set(id, { id, brief, mixes: [], orders: [] })
    return groups.get(id)!
  }
  for (const p of plans) group(p.brief).plan = p
  for (const o of orders) group(o.brief).orders.push(o)
  for (const mix of mixes) {
    const { brief, ids } = mix.licensing
    if (brief) group(brief).mixes.push(mix)
    else if (ids) {
      const existing = groups.get(keyOf(ids))
      if (existing) existing.mixes.push(mix)
    }
  }
  return Array.from(groups.values())
}

export function payments(orders: Saved[], accounts: Campaign['accounts'] = []) {
  const payees = new Map<string, bigint>()
  const passkeySpent = accounts.reduce((sum, a) => sum + BigInt(a.spent), 0n)
  let spent = passkeySpent
  for (const o of orders) {
    if (o.state !== 'settled' || accounts.some(a => a.contractId === o.account)) continue
    for (const { payee, price } of o.order.purchase.items) {
      if (payee === o.account || !BigInt(price)) continue
      spent += BigInt(price)
      payees.set(payee, (payees.get(payee) ?? 0n) + BigInt(price))
    }
  }
  return { spent, payees, passkeySpent }
}

export function delivery(o: Saved, brief: Brief, reviews: ProducerReview[] | undefined, now: number) {
  const terms = o.order.privateTerms
  const from = Math.max(...terms.map((t) => +t.validFrom))
  const until = Math.min(...terms.map((t) => +t.validUntil))
  const matches =
    terms.length > 0 &&
    terms.length === o.order.purchase.items.length &&
    terms.every((t) => keyOf(t) === keyOf(brief) && t.useCode === brief.useCode) &&
    +brief.useAt >= from &&
    +brief.useAt < until
  const decision = reviews && o.editionDigest && deliveryDecision(reviews, o.editionDigest, o.txHash, o.digest)
  const review = !reviews ? 'Unchecked' : typeof decision === 'object' ? decision.label : 'Unconfirmed'
  const rights =
    o.state !== 'settled' ? 'Payment ' + o.state : !matches ? 'Check brief' : licenseStatus(from, until, now).label
  const evidence = o.proof?.length && o.editionDigest && o.masterDigest && o.ledger
  const blocked = !matches || o.state !== 'settled' || now < from || now >= until
  const status = blocked ? 'Blocked' : !evidence ? 'Needs evidence' : review === 'Approved' ? 'Ready' : 'Review'
  return { rights, review, status, from, until }
}
