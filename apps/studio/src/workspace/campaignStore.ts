import { Dexie, type Table } from 'dexie'
import type { Brief } from '../catalog/brief'

export type Plan = {
  scope: string
  id: string
  brief: Brief
  requirements: string
  budget: string
  updated: number
}
type Download = { txHash: string; name: string; at: number }

class CampaignStore extends Dexie {
  plans!: Table<Plan, [string, string]>
  downloads!: Table<Download, number>
  constructor() {
    super('stemproof-campaigns')
    this.version(1).stores({ plans: '[scope+id],scope', downloads: '++,txHash' })
  }
}
export const campaigns = new CampaignStore()

export function recordDownload(txHash: string, name: string) {
  // History is best effort. A storage failure must never prevent delivery.
  void campaigns.downloads.add({ txHash, name, at: Date.now() }).catch(() => {
    console.warn('Could not record the delivery download locally.')
  })
}
