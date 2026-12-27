import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import type postgres from 'postgres'
import { z } from 'zod'
import { TESTNET_USDC } from '../../../packages/stellar/src/assets.ts'
import type { ChallengeScope } from './authNonce.ts'
import type { V4SaCatalog } from './catalogV4Sa.ts'

export const X402_PROTOCOL = 'x402-stellar/1'
export const MPP_COMPAT_HEADER = 'mpp-stellar/1; protocol="x402-stellar/1"'
export const CHALLENGE_TTL_MS = 10 * 60 * 1000

export const hex64 = z.string().regex(/^[a-f0-9]{64}$/)
export const posIntStr = z
  .string()
  .regex(/^\d+$/)
  .refine((v) => {
    try {
      return BigInt(v) > 0n
    } catch {
      return false
    }
  }, 'Amount must be a positive integer')

export const isStellarAddress = (v: string) =>
  StrKey.isValidEd25519PublicKey(v) || StrKey.isValidMuxedContract(v) || StrKey.isValidContract(v)

export const procureRequestSchema = z.strictObject({
  networkId: hex64.optional(),
  smartAccount: z.string().refine((v) => StrKey.isValidContract(v), 'Invalid smart account contract ID'),
  delegateId: z.uuid(),
  stemId: z.string().trim().min(1).max(128),
  idempotencyKey: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9._:-]+$/),
  asset: z.string().refine((v) => StrKey.isValidContract(v), 'Invalid asset SAC ID'),
  amountUnits: posIntStr,
  items: z.array(z.strictObject({ source: hex64, payee: z.string().refine(isStellarAddress), price: posIntStr })).min(1).max(16).optional(),
  sessionMaxPerOrder: posIntStr.optional(),
  sessionRequiredRightsMask: z.number().int().min(0).max(0xffff).optional(),
  payee: z.string().refine(isStellarAddress, 'Invalid payee address'),
  requiredRightsMask: z.number().int().min(0).max(0xffff).default(0),
  orderDigest: hex64,
  privateOffer: z.boolean().default(false),
  rightsEscalation: z.boolean().default(false),
  escalationNote: z.string().trim().max(500).optional(),
  deliverable: z
    .strictObject({
      wavBase64: z.string().min(1).max(16 * 1024 * 1024),
      backupBase64: z.string().max(16 * 1024 * 1024).optional(),
      briefJson: z.string().min(2).max(128 * 1024),
      policyJson: z.string().min(2).max(128 * 1024),
      validatorsToml: z.string().min(1).max(128 * 1024),
    })
    .optional(),
})

export const paymentProofSchema = z.strictObject({
  txHash: hex64,
  profile: z.string().trim().min(1).max(128),
  orderId: hex64,
})

export const decisionSchema = z.strictObject({
  decision: z.enum(['hold', 'request_replacement', 'refuse']),
  note: z.string().trim().max(500).optional(),
})

export const pauseSchema = z.strictObject({
  paused: z.boolean(),
})

export const sep53HeaderSchema = z.strictObject({
  wallet: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v)),
  nonceId: z.uuid(),
  signature: z.string().regex(/^[a-f0-9]{128}$/),
  resourceId: z.string().trim().min(1).max(128),
  payloadDigest: hex64.optional(),
})

export type EscalationReason =
  | 'private_offer'
  | 'rights_escalation'
  | 'rights_mask_mismatch'
  | 'over_per_order_cap'
  | 'over_cumulative_cap'
  | 'delegate_expired'
  | 'delegate_revoked'
  | 'delegate_paused'
  | 'account_inactive'

export interface DelegatePolicyInput {
  accountStatus: 'active' | 'expired' | 'revoked'
  accountExpiresAt: string
  accountBudgetCap: string
  accountMaxPerOrder: string
  delegateRole: 'editor' | 'supervisor_agent'
  delegateRevokedAt: string | null
  onChainDelegateActive?: boolean
  delegatePausedAt?: string | null
  delegateExpiresAt: string
  delegateBudgetCap: string
  delegateMaxPerOrder: string
  delegateRequiredRightsMask: number
  humanApprovalRequiredForPrivate: boolean
  accountSpentUnits?: string
  spentUnits: string
  requestedAmountUnits: string
  requestedRightsMask: number
  privateOffer: boolean
  rightsEscalation: boolean
  nowMs?: number
}

export type DelegatePolicyDecision =
  | {
      allowed: true
      remainingCapUnits: string
      effectiveCapUnits: string
      effectiveMaxPerOrderUnits: string
    }
  | {
      allowed: false
      code: 'HUMAN_APPROVAL_REQUIRED'
      reason: EscalationReason
      message: string
      remainingCapUnits: string
      effectiveCapUnits: string
      effectiveMaxPerOrderUnits: string
    }

export function evaluateDelegatePolicy(input: DelegatePolicyInput): DelegatePolicyDecision {
  const nowMs = input.nowMs ?? Date.now()
  const accountCap = BigInt(input.accountBudgetCap)
  const delegateCap = BigInt(input.delegateBudgetCap)
  const effectiveCap = accountCap < delegateCap ? accountCap : delegateCap
  const accountMax = BigInt(input.accountMaxPerOrder)
  const delegateMax = BigInt(input.delegateMaxPerOrder)
  const effectiveMax = accountMax < delegateMax ? accountMax : delegateMax
  const spent = BigInt(input.spentUnits)
  const requested = BigInt(input.requestedAmountUnits)
  const accountLeft = accountCap - BigInt(input.accountSpentUnits ?? input.spentUnits)
  const delegateLeft = delegateCap - spent
  const left = accountLeft < delegateLeft ? accountLeft : delegateLeft
  const remaining = left > 0n ? left : 0n
  const base = {
    remainingCapUnits: remaining.toString(),
    effectiveCapUnits: effectiveCap.toString(),
    effectiveMaxPerOrderUnits: effectiveMax.toString(),
  }

  if (input.accountStatus !== 'active' || Date.parse(input.accountExpiresAt) <= nowMs) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'account_inactive',
      message: 'Campaign smart account is expired or inactive. Re-enable or renew before spending.',
      ...base,
    }
  }
  if (input.delegateRole !== 'supervisor_agent' || input.delegateRevokedAt !== null || input.onChainDelegateActive === false) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'delegate_revoked',
      message: 'Supervisor agent delegate is revoked or does not hold agent spending authority.',
      ...base,
    }
  }
  if (input.delegatePausedAt) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'delegate_paused',
      message: 'Supervisor agent delegate is paused. Resume it before automated spending.',
      ...base,
    }
  }
  if (Date.parse(input.delegateExpiresAt) <= nowMs) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'delegate_expired',
      message: 'Supervisor agent delegate grant has expired. Renew the delegate to continue.',
      ...base,
    }
  }
  if (input.privateOffer && input.humanApprovalRequiredForPrivate) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'private_offer',
      message: 'Private negotiated offers require explicit human approval and manual signing.',
      ...base,
    }
  }
  if (input.rightsEscalation) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'rights_escalation',
      message: 'This procurement requests expanded rights beyond the session policy. Confirm manually.',
      ...base,
    }
  }
  if (
    input.delegateRequiredRightsMask !== 0 &&
    (input.requestedRightsMask & input.delegateRequiredRightsMask) !== input.delegateRequiredRightsMask
  ) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'rights_mask_mismatch',
      message: 'Requested recording rights do not satisfy the delegate required rights mask.',
      ...base,
    }
  }
  if (requested > effectiveMax) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'over_per_order_cap',
      message: 'Order amount exceeds the per-order delegated spend limit.',
      ...base,
    }
  }
  if (requested > remaining) {
    return {
      allowed: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'over_cumulative_cap',
      message: 'Order amount exceeds the remaining cumulative campaign spend cap.',
      ...base,
    }
  }
  return {
    allowed: true,
    ...base,
  }
}

export interface X402Challenge {
  items?: { source: string; payee: string; price: string }[]
  networkId: string
  epoch: string
  checkout: string
  asset: string
  amountUnits: string
  payee: string
  requiredRightsMask: number
  orderDigest: string
  expiresAt: string
  idempotencyKey: string
}

export interface ReviewReportEnvelope {
  overall: 'pass' | 'fail' | 'unknown'
  exitCode: 0 | 1 | 2
  findings: Array<{ check?: string; code?: string; status?: string; detail?: string; message?: string }>
  raw: Record<string, unknown>
}

export interface AgentPayRouteOptions {
  scope: ChallengeScope
  checkoutContract: string
  nativeSac?: string
  assetSymbols?: Readonly<Record<string, 'XLM' | 'USDC'>>
  readChainCounters?: (smartAccount: string, asset: string, delegatePubkey: string) => Promise<{
    account: bigint; delegate: bigint; active: boolean
  } | null>
  verifySettlementProof?: (
    proof: z.infer<typeof paymentProofSchema>,
    challenge: X402Challenge,
    smartAccount?: string,
    delegatePubkey?: string,
  ) => Promise<{ ok: boolean; kind?: 'checkout_v4'; error?: string; certified?: boolean }>
  v4SaCatalog?: V4SaCatalog
  v4SaEpoch?: string
  registerReceipt?: (txHash: string) => Promise<{ state: string; reason?: string }>
  getReceiptBundle?: (txHash: string) => Promise<{ state: string; bundle?: Buffer; ledger?: number; reason?: string }>
  verifyDeliverableFromReceipt?: (input: {
    txHash: string
    orderId: string
    bundle: Buffer
    ledger?: number
    stemId: string
    smartAccount: string
    delegatePubkey: string
    rootPubkeyHex: string
    accountExpiresAt: string
    challenge: X402Challenge
  }) => Promise<ReviewReportEnvelope>
  verifyDeliverable?: (
    deliverable: NonNullable<z.infer<typeof procureRequestSchema>['deliverable']> | undefined,
    challenge: X402Challenge,
  ) => Promise<ReviewReportEnvelope>
}

export interface SmartAccountRow {
  contract_id: string
  network_id: string
  owner_wallet: string | null
  asset: string
  budget_cap: string
  max_per_order: string
  expires_at: Date | string
  status: 'active' | 'expired' | 'revoked'
}

export interface DelegateRow {
  id: string
  smart_account: string
  delegate_pubkey: string
  role: 'editor' | 'supervisor_agent'
  max_per_order: string
  budget_cap: string
  required_rights_mask: number
  human_approval_required_for_private: boolean
  expires_at: Date | string
  revoked_at: Date | string | null
  paused_at: Date | string | null
}

export interface ProcurementRow {
  procurement_id: string
  network_id: string
  smart_account: string
  delegate_id: string
  idempotency_key: string
  challenge_digest: string
  payload_hash: string | null
  state: 'challenged' | 'awaiting_human' | 'settled' | 'verifying' | 'approved' | 'quarantined' | 'refused'
  verification_overall: 'pass' | 'fail' | 'unknown' | null
  verification_report: unknown
  stem_id: string | null
  asset: string | null
  amount_units: string | null
  payee: string | null
  required_rights_mask: number
  private_offer: boolean
  escalation_reason: EscalationReason | null
  tx_hash: string | null
  settled_at: Date | string | null
  challenge_json: X402Challenge | null
  review_items: unknown
  expires_at: Date | string | null
  resolution_note: string | null
  created_at: Date | string
  updated_at: Date | string
}

export type SqlLike = postgres.Sql | postgres.TransactionSql

export function toIso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  return v instanceof Date ? v.toISOString() : v
}

export function resolveAssetSymbol(
  asset: string | null,
  custom?: Readonly<Record<string, 'XLM' | 'USDC'>>,
): 'XLM' | 'USDC' {
  if (!asset) return 'XLM'
  if (custom?.[asset]) return custom[asset]!
  if (asset === TESTNET_USDC.contractId) return 'USDC'
  return 'XLM'
}

function delegateWalletAddress(delegatePubkeyHex: string): string | null {
  try {
    if (!/^[a-f0-9]{64}$/i.test(delegatePubkeyHex)) return null
    return StrKey.encodeEd25519PublicKey(Buffer.from(delegatePubkeyHex, 'hex'))
  } catch {
    return null
  }
}

export function canOwnerManage(account: SmartAccountRow, callerWallet: string): boolean {
  // Accounts registered with owner_wallet enforce strict ownership.
  return Boolean(account.owner_wallet && account.owner_wallet === callerWallet)
}

export function canCallerAccessDelegate(
  account: SmartAccountRow,
  delegate: DelegateRow,
  callerWallet: string,
): boolean {
  if (account.owner_wallet && account.owner_wallet === callerWallet) return true
  const delWallet = delegateWalletAddress(delegate.delegate_pubkey)
  if (delWallet && delWallet === callerWallet) return true
  return false
}

export function parsePaymentProofHeader(raw: string): z.infer<typeof paymentProofSchema> | null {
  try {
    const decoded = Buffer.from(raw.trim(), 'base64').toString('utf8')
    const parsed = paymentProofSchema.safeParse(JSON.parse(decoded))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function decodeJsonb<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value)
      return parsed && typeof parsed === 'object' ? (parsed as T) : null
    } catch {
      return null
    }
  }
  return typeof value === 'object' ? (value as T) : null
}

export function canonicalChallenge(c: X402Challenge): string {
  return JSON.stringify({
    networkId: c.networkId,
    epoch: c.epoch,
    checkout: c.checkout,
    asset: c.asset,
    amountUnits: c.amountUnits,
    payee: c.payee,
    requiredRightsMask: c.requiredRightsMask,
    orderDigest: c.orderDigest,
    items: c.items,
    expiresAt: c.expiresAt,
    idempotencyKey: c.idempotencyKey,
  })
}

export function computePayloadHash(req: z.infer<typeof procureRequestSchema>): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        smartAccount: req.smartAccount,
        delegateId: req.delegateId,
        stemId: req.stemId,
        asset: req.asset,
        amountUnits: req.amountUnits,
        payee: req.payee,
        requiredRightsMask: req.requiredRightsMask,
        orderDigest: req.orderDigest,
        ...(req.items && { items: req.items }),
        sessionMaxPerOrder: req.sessionMaxPerOrder,
        sessionRequiredRightsMask: req.sessionRequiredRightsMask,
        privateOffer: req.privateOffer,
        rightsEscalation: req.rightsEscalation,
      }),
    )
    .digest('hex')
}

export function exitCodeForOverall(overall: 'pass' | 'fail' | 'unknown'): 0 | 1 | 2 {
  if (overall === 'pass') return 0
  if (overall === 'fail') return 1
  return 2
}

export function mapProcurement(row: ProcurementRow, assetSymbols?: Readonly<Record<string, 'XLM' | 'USDC'>>) {
  return {
    procurementId: row.procurement_id,
    networkId: row.network_id,
    smartAccount: row.smart_account,
    delegateId: row.delegate_id,
    idempotencyKey: row.idempotency_key,
    challengeDigest: row.challenge_digest,
    state: row.state,
    verificationOverall: row.verification_overall,
    exitCode: row.verification_overall ? exitCodeForOverall(row.verification_overall) : null,
    verificationReport: decodeJsonb<Record<string, unknown>>(row.verification_report),
    stemId: row.stem_id,
    asset: row.asset,
    assetSymbol: resolveAssetSymbol(row.asset, assetSymbols),
    amountUnits: row.amount_units,
    payee: row.payee,
    requiredRightsMask: row.required_rights_mask,
    privateOffer: row.private_offer,
    escalationReason: row.escalation_reason,
    txHash: row.tx_hash,
    settledAt: toIso(row.settled_at),
    challenge: decodeJsonb<X402Challenge>(row.challenge_json),
    reviewItems: decodeJsonb<X402Challenge['items']>(row.review_items),
    expiresAt: toIso(row.expires_at),
    resolutionNote: row.resolution_note,
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
  }
}
