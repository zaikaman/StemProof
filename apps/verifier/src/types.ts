export type Status = 'pass' | 'fail' | 'unknown'
export type Check = 'structure' | 'audio' | 'recognition' | 'signatures' | 'scope' | 'settlement' | 'edition'
export interface Finding {
  check: Check
  target: string
  status: Status
  reason: string
  detail: string
  expected: unknown
  actual: unknown
}
export interface Transfer {
  payee: string
  stroops: string
}
export interface Context {
  campaignId: string | null
  recipientId: string | null
  useCode: number | null
  useAt: string | null
  policyId: string | null
  policyHash: string | null
  policyDate: string | null
  editionDigest: string | null
  masterDigest: string | null
  orderDigest: string | null
  txHash: string | null
  networkId: string | null
  ledger: number | null
  purchasedAt: string | null
  transfers: Transfer[] | null
  backupUsed: boolean
}
export interface Report {
  schema: 'stemproof/review/1'
  overall: Status
  context: Context
  findings: Finding[]
}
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
}
