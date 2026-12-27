import type { BadgeTone } from '@stemproof/ui'
import { download, enc } from '../catalog/api'
import { history } from '../catalog/mixRecovery'
import { list } from '../timeline/projects'
import { walletAccounts } from './budgetSync'
import { groupCampaigns, type Campaign } from './campaign'
import { campaigns } from './campaignStore'

export const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
export const primary = 'fc-btn fc-btn-primary fc-btn-sm'
export const views = ['Overview', 'Music', 'Deliverables', 'Reviews', 'Rights', 'Activity'].map((id) => ({ id, label: id }))
export const date = (ms: number) =>
  !Number.isFinite(new Date(ms).getTime())
    ? 'Unknown date'
    : new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
export const href = (id: string) => '#campaigns?id=' + id
export const json = (name: string, data: unknown) => download(name, new Blob([enc(data)], { type: 'application/json' }))

export function reviewTone(label: string): BadgeTone {
  const s = label.toLowerCase()
  if (s.includes('approved')) return 'pass'
  if (s.includes('change') || s.includes('needs') || s.includes('review')) return 'warn'
  if (s.includes('reject') || s.includes('declin')) return 'fail'
  return 'neutral'
}

export function rightsTone(label: string): BadgeTone {
  const s = label.toLowerCase()
  if (s.includes('active') || s.includes('valid')) return 'pass'
  if (s.includes('expired') || s.includes('check brief') || s.includes('failed')) return 'fail'
  if (s.includes('pending') || s.includes('not yet') || s.includes('upcoming')) return 'warn'
  return 'neutral'
}

export function orderStateTone(state: string): BadgeTone {
  if (state === 'settled') return 'pass'
  if (state === 'failed') return 'fail'
  return 'warn'
}

export function deliveryStatusTone(status: string): BadgeTone {
  if (status === 'Ready') return 'pass'
  if (status === 'Blocked') return 'fail'
  if (status === 'Needs evidence' || status === 'Review') return 'warn'
  return 'neutral'
}

export async function loadCampaignData(scope: string, account?: string) {
  const orders = account ? await history(account) : []
  const plans = await campaigns.plans.where('scope').equals(scope).toArray()
  const downloads = await campaigns.downloads
    .where('txHash')
    .anyOf(orders.map((o) => o.txHash))
    .toArray()
  const guestPlans = scope === 'guest' ? [] : await campaigns.plans.where('scope').equals('guest').toArray()
  const groups = groupCampaigns(plans, await list(true), orders)
  if (account) {
    const accounts = await walletAccounts(account)
    for (const group of groups) {
      group.accounts = accounts.filter(a => a.campaignId === group.id)
        .map(({ contractId, spent, budgetCap, budgetCheckedAt, assetSymbol }) =>
          ({ contractId, spent, budgetCap, assetSymbol, ...(budgetCheckedAt && { budgetCheckedAt }) }))
    }
  }
  return { guestPlans, groups, downloads }
}

export const hasPurchases = (c: Campaign) => c.orders.length > 0 || !!c.accounts?.some(a => BigInt(a.spent) > 0n)
export type CampaignData = Awaited<ReturnType<typeof loadCampaignData>>
