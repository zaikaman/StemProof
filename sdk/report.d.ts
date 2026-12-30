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
  renditionDigest?: string | null
  renditionTransform?: string | null
}
export interface Report {
  schema: 'stemproof/review/1' | 'stemproof/review/2'
  overall: Status
  context: Context
  findings: Finding[]
}

/** Checks a Testnet settlement only. No campaign or audio verdict. */
export type SettlementPolicyError =
  | 'NO_POLICY' | 'LIMIT' | 'BAD_POLICY' | 'BAD_VALIDATORS' | 'VALIDATOR_MISMATCH'
  | 'NETWORK_MISMATCH' | 'WRONG_ASSET' | 'ASSET_NOT_ALLOWED' | 'BAD_ROSTER' | 'ZK_VK_UNTRUSTED'

export interface ConfidentialReport {
  proofSystem: 'UltraHonk-ZK' | 'UltraHonk-non-ZK' | null
  status: Status
  reason: SettlementPolicyError | 'CONFIDENTIAL_MATCH' | 'CONFIDENTIAL_MISMATCH' | 'VIEW_KEY_MISSING'
  amount: string | null
  orderId: string | null
  tx: string | null
  ledger: number | null
  payer: string | null
  payee: string | null
  source: string | null
}

export interface ComplianceReport {
  status: 'pass' | 'fail'
  reason: SettlementPolicyError | 'ZK_PROOF_MATCH' | 'ZK_PROOF_INVALID' | 'ZK_INPUT_MISMATCH'
  vkHash: string
  briefCommitment: string | null
  termsCommitment: string | null
  orderId: string | null
  tx: string | null
  ledger: number | null
  payer: string | null
  source: string | null
  grantedFlags: number | null
}
