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
  payeeMuxId?: string | null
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
  asset?: string | null
  assetSymbol?: string | null
  payeeMuxIds?: (string | null)[] | null
  pqAlgorithm?: string | null
  pqKeyIds?: string[] | null
  smartAccount?: string | null
  delegateId?: string | null
}
export interface Report {
  schema: 'stemproof/review/1'
  overall: Status
  context: Context
  findings: Finding[]
}
