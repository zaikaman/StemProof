import type { BadgeTone, ProducerReview } from '@stemproof/ui'
import { parseXlm } from '../orders/money'
import { delivery, payments, type Campaign } from './campaign'
import { toBase64 } from './recoveryExport'

export function safeParseXlm(value?: string): bigint | undefined {
  if (!value) return undefined
  try {
    return parseXlm(value)
  } catch {
    return undefined
  }
}

export function campaignHealth(c: Campaign, hasWallet: boolean, nowSec: number) {
  const roots = c.mixes.filter((m) => !m.parent)
  const activeMixes = roots.filter((m) => !m.archivedAt)
  const { spent, payees, passkeySpent, usdc, wallets } = payments(c.orders, c.accounts)
  const budget = safeParseXlm(c.plan?.budget)
  const overBudget = hasWallet && budget !== undefined && spent > budget
  const settledOrders = c.orders.filter((o) => o.state === 'settled')
  const hasFailed = c.orders.some((o) => o.state === 'failed')
  const hasPending = c.orders.some((o) => o.state === 'pending')
  const hasLicenseIssue = settledOrders.some((o) => {
    const rights = delivery(o, c.brief, undefined, nowSec).rights
    return rights === 'Check brief' || rights === 'Expired'
  })
  const needsEvidence = settledOrders.some((o) => !(o.proof?.length && o.editionDigest && o.masterDigest && o.ledger))

  let rail: 'pass' | 'warn' | 'fail' | 'neutral' = 'neutral'
  let badge: { tone: BadgeTone; label: string } = { tone: 'neutral', label: 'Brief saved' }

  if (hasWallet && overBudget) {
    rail = 'fail'
    badge = { tone: 'fail', label: 'Over budget' }
  } else if (hasWallet && hasFailed) {
    rail = 'fail'
    badge = { tone: 'fail', label: 'Payment failed' }
  } else if (hasWallet && hasLicenseIssue) {
    rail = 'fail'
    badge = { tone: 'fail', label: 'Check license' }
  } else if (hasWallet && hasPending) {
    rail = 'warn'
    badge = { tone: 'warn', label: 'Payment pending' }
  } else if (hasWallet && needsEvidence) {
    rail = 'warn'
    badge = { tone: 'warn', label: 'Needs evidence' }
  } else if (hasWallet && settledOrders.length > 0) {
    rail = 'pass'
    badge = { tone: 'pass', label: 'Licensed' }
  } else if (passkeySpent > 0n || usdc.passkeySpent > 0n) {
    badge = { tone: 'neutral', label: 'Passkey spend' }
  } else if (activeMixes.length > 0) {
    badge = { tone: 'neutral', label: 'In progress' }
  } else if (roots.length > 0) {
    badge = { tone: 'neutral', label: 'Archived' }
  }

  return {
    mixCount: roots.length,
    activeMixCount: activeMixes.length,
    spent,
    passkeySpent,
    usdc,
    wallets,
    payees,
    budget,
    overBudget,
    rail,
    badge,
  }
}

export function campaignReport(
  { brief, orders, accounts }: Campaign,
  spent: bigint,
  events: { at: number; text: string }[],
  checked: number | undefined,
  matched: ProducerReview[],
) {
  return {
    schema: 'stemproof/campaign-report/1',
    network: 'Stellar Testnet',
    createdAt: new Date().toISOString(),
    source: accounts?.length
      ? 'Studio order history and campaign account spending snapshots. Verify each master independently.'
      : 'Local order history. Verify each master independently with its private backup and trusted brief.',
    ...(accounts?.length && { campaignAccounts: accounts }),
    brief,
    spentStroops: String(spent),
    spentByAssetUnits: { XLM: String(spent), USDC: String(payments(orders, accounts).usdc.spent) },
    activity: events,
    purchases: orders.map((o) => ({
      txHash: o.txHash,
      state: o.state,
      ledger: o.ledger,
      orderDigest: o.digest,
      editionDigest: o.editionDigest,
      masterDigest: o.masterDigest,
      editions: o.cuts?.map(({ format, editionDigest, masterDigest, recipe, signature }) => ({
        format, editionDigest, masterDigest, recipeBase64: toBase64(recipe), signature,
      })),
      brief: o.brief,
      purchase: o.order.purchase,
      asset: o.order.purchase.asset ?? o.order.purchase.nativeSac,
      settlementMode: o.settlementMode ?? 'plaintext',
      payeeMuxIds: o.order.purchase.items.map((item) => item.payeeMuxId ?? null),
      pqKeyIds: o.order.purchase.items.map((item) => item.pqKeyId ?? null),
      viewKeyRef: o.viewKeyRef ?? null,
      zkProofRef: o.zkProofRef ?? null,
      settlementProofBase64: o.proof ? toBase64(o.proof) : null,
    })),
    reviewsCheckedAt: checked !== undefined ? new Date(checked).toISOString() : null,
    reviewReceipts: checked !== undefined
      ? matched
          .filter((r) => r.txHash)
          .flatMap((r) => r.decisions?.flatMap((d) => (d.receipt ? [d.receipt] : [])) ?? [])
      : null,
  }
}
