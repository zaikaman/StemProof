import type { Report } from '../../../sdk/report'
export type * from '../../../sdk/report'

export interface Item {
  slot: number
  musician: string
  source: string
  terms: string
  payee: string
  price: string
  minPrice: string
  allowedFlags: number
  grantedFlags: number
  validFrom: string
  validUntil: string
  useCode: number
  agreementDigest: string
  grantSignature: string
}
export interface Terms {
  salt: string
  campaignId: string
  recipientId: string
  editor: string
  useCode: number
  validFrom: string
  validUntil: string
  flags: number
  initialRecipe: string | null
  agreement: string
}
export interface Manifest {
  schema: 'stemproof/manifest/2'
  purchase: {
    networkId: string
    checkout: string
    nativeSac: string
    payer: string
    orderId: string
    items: Item[]
  }
  privateTerms: Terms[]
  edition: {
    transactionHash: string
    editor: string
    recipe: string
    masterDigest: string
    signature: string
  }
}
export interface Review {
  report: Report
  manifest: Manifest | null
  verifiedCheckout?: string
}
