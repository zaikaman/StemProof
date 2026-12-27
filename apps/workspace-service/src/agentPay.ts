import { agentLibrary, checkedOriginal } from './agentLibrary.ts'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { StrKey } from '@stellar/stellar-sdk'
import { Hono, type Context } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'

let wasmInitialized = false
function ensureWasm() {
  if (wasmInitialized) return
  wasm.initSync({ module: readFileSync(new URL('../../../generated/stemproof_bg.wasm', import.meta.url)) })
  wasmInitialized = true
}
import { TESTNET_USDC } from '../../../packages/stellar/src/assets.ts'
import { consumeVerifiedNonce, type AuthAction, type ChallengeScope } from './authNonce.ts'
import { studioIdentity } from './studioSync.ts'
import type { V4SaCatalog } from './catalogV4Sa.ts'

export const X402_PROTOCOL = 'x402-stellar/1'
export const MPP_COMPAT_HEADER = 'mpp-stellar/1; protocol="x402-stellar/1"'
export const CHALLENGE_TTL_MS = 10 * 60 * 1000

const hex64 = z.string().regex(/^[a-f0-9]{64}$/)
const posIntStr = z
  .string()
  .regex(/^\d+$/)
  .refine((v) => {
    try {
      return BigInt(v) > 0n
    } catch {
      return false
    }
  }, 'Amount must be a positive integer')

const isStellarAddress = (v: string) =>
  StrKey.isValidEd25519PublicKey(v) || StrKey.isValidMuxedContract(v) || StrKey.isValidContract(v)

const procureRequestSchema = z.strictObject({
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

const paymentProofSchema = z.strictObject({
  txHash: hex64,
  profile: z.string().trim().min(1).max(128),
  orderId: hex64,
})

const decisionSchema = z.strictObject({
  decision: z.enum(['hold', 'request_replacement', 'refuse']),
  note: z.string().trim().max(500).optional(),
})

const pauseSchema = z.strictObject({
  paused: z.boolean(),
})

const sep53HeaderSchema = z.strictObject({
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
  if (input.delegateRole !== 'supervisor_agent' || input.delegateRevokedAt !== null) {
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
  ) => Promise<{ ok: boolean; kind?: 'checkout_v4' | 'transfer'; error?: string; certified?: boolean }>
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

interface SmartAccountRow {
  contract_id: string
  network_id: string
  owner_wallet: string | null
  asset: string
  budget_cap: string
  max_per_order: string
  expires_at: Date | string
  status: 'active' | 'expired' | 'revoked'
}

interface DelegateRow {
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

interface ProcurementRow {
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
  expires_at: Date | string | null
  resolution_note: string | null
  created_at: Date | string
  updated_at: Date | string
}

type SqlLike = postgres.Sql | postgres.TransactionSql

function toIso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  return v instanceof Date ? v.toISOString() : v
}

function resolveAssetSymbol(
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

function canOwnerManage(account: SmartAccountRow, callerWallet: string): boolean {
  // Accounts registered with owner_wallet enforce strict ownership.
  return Boolean(account.owner_wallet && account.owner_wallet === callerWallet)
}

function canCallerAccessDelegate(
  account: SmartAccountRow,
  delegate: DelegateRow,
  callerWallet: string,
): boolean {
  if (account.owner_wallet && account.owner_wallet === callerWallet) return true
  const delWallet = delegateWalletAddress(delegate.delegate_pubkey)
  if (delWallet && delWallet === callerWallet) return true
  return false
}

export async function authenticateCaller(
  c: Context,
  sql: postgres.Sql,
  scope: ChallengeScope,
  expectedAction: AuthAction,
  binding: { resourceId?: string; payloadDigest?: string } = {},
): Promise<string | null> {
  const bearer = c.req.header('Authorization')
  if (bearer) {
    const identity = await studioIdentity(sql, bearer)
    return identity ? identity.wallet : null
  }
  const proofRaw = c.req.header('X-StemProof-Auth')
  if (proofRaw) {
    try {
      const parsed = sep53HeaderSchema.safeParse(JSON.parse(Buffer.from(proofRaw, 'base64').toString('utf8')))
      if (!parsed.success) return null
      if (binding.resourceId !== undefined && parsed.data.resourceId !== binding.resourceId) return null
      if (binding.payloadDigest !== undefined && parsed.data.payloadDigest !== binding.payloadDigest) return null
      const ok = await consumeVerifiedNonce(
        sql,
        {
          nonceId: parsed.data.nonceId,
          wallet: parsed.data.wallet,
          action: expectedAction,
          resourceId: binding.resourceId ?? parsed.data.resourceId,
          ...(binding.payloadDigest !== undefined
            ? { payloadDigest: binding.payloadDigest }
            : parsed.data.payloadDigest
              ? { payloadDigest: parsed.data.payloadDigest }
              : {}),
          signature: parsed.data.signature,
        },
        scope,
      )
      return ok ? parsed.data.wallet : null
    } catch {
      return null
    }
  }
  return null
}

function parsePaymentProofHeader(raw: string): z.infer<typeof paymentProofSchema> | null {
  try {
    const decoded = Buffer.from(raw.trim(), 'base64').toString('utf8')
    const parsed = paymentProofSchema.safeParse(JSON.parse(decoded))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function decodeJsonb<T>(value: unknown): T | null {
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

function canonicalChallenge(c: X402Challenge): string {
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

function computePayloadHash(req: z.infer<typeof procureRequestSchema>): string {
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

function exitCodeForOverall(overall: 'pass' | 'fail' | 'unknown'): 0 | 1 | 2 {
  if (overall === 'pass') return 0
  if (overall === 'fail') return 1
  return 2
}

function normalizeReviewReport(rawJson: unknown): {
  envelope: ReviewReportEnvelope
  manifest: Record<string, unknown> | null
} {
  const outer = (rawJson && typeof rawJson === 'object' ? rawJson : {}) as Record<string, unknown>
  const reportObj = (
    outer.report && typeof outer.report === 'object' ? outer.report : outer
  ) as Record<string, unknown>
  const manifestObj =
    outer.manifest && typeof outer.manifest === 'object'
      ? (outer.manifest as Record<string, unknown>)
      : null
  const overallRaw = String(reportObj.overall ?? 'unknown').toLowerCase()
  const overall: 'pass' | 'fail' | 'unknown' =
    overallRaw === 'pass' ? 'pass' : overallRaw === 'fail' ? 'fail' : 'unknown'
  const checks = Array.isArray(reportObj.checks)
    ? reportObj.checks
    : Array.isArray(reportObj.findings)
      ? reportObj.findings
      : []
  const findings = checks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...(typeof item.check === 'string' ? { check: item.check } : {}),
      ...(typeof item.code === 'string' ? { code: item.code } : {}),
      ...(typeof item.status === 'string' ? { status: item.status } : {}),
      ...(typeof item.detail === 'string' ? { detail: item.detail } : {}),
      ...(typeof item.message === 'string' ? { message: item.message } : {}),
    }))
  return {
    envelope: {
      overall,
      exitCode: exitCodeForOverall(overall),
      findings,
      raw: reportObj,
    },
    manifest: manifestObj,
  }
}

export async function defaultVerifyDeliverable(
  deliverable: NonNullable<z.infer<typeof procureRequestSchema>['deliverable']> | undefined,
  challenge: X402Challenge,
): Promise<ReviewReportEnvelope> {
  if (!deliverable) {
    return {
      overall: 'unknown',
      exitCode: 2,
      findings: [
        {
          check: 'evidence',
          code: 'EVIDENCE_MISSING',
          status: 'unknown',
          detail: 'No deliverable WAV, brief, policy, or validators were provided for offline verification.',
        },
      ],
      raw: {
        schema: 'stemproof/review/2',
        overall: 'unknown',
        checks: [
          {
            check: 'evidence',
            code: 'EVIDENCE_MISSING',
            status: 'unknown',
            detail: 'No deliverable WAV, brief, policy, or validators were provided for offline verification.',
          },
        ],
      },
    }
  }
  const wav = Buffer.from(deliverable.wavBase64, 'base64')
  const backup = deliverable.backupBase64 ? Buffer.from(deliverable.backupBase64, 'base64') : null
  const brief = Buffer.from(deliverable.briefJson, 'utf8')
  const policy = Buffer.from(deliverable.policyJson, 'utf8')
  const validators = Buffer.from(deliverable.validatorsToml, 'utf8')
  ensureWasm()
  const raw = JSON.parse(wasm.review(wav, backup, brief, policy, validators))
  const { envelope, manifest } = normalizeReviewReport(raw)

  if (envelope.overall === 'pass') {
    const failBinding = (code: string, detail: string): ReviewReportEnvelope => ({
      overall: 'fail',
      exitCode: 1,
      findings: [...envelope.findings, { check: 'challenge_binding', code, status: 'fail', detail }],
      raw: {
        ...envelope.raw,
        overall: 'fail',
        checks: [...envelope.findings, { check: 'challenge_binding', code, status: 'fail', detail }],
      },
    })
    if (!manifest) {
      return failBinding(
        'CHALLENGE_BINDING_MISSING',
        'Passing verification report did not include a signed manifest to bind to the x402 challenge.',
      )
    }
    const manifestDigest = typeof manifest.orderDigest === 'string' ? manifest.orderDigest : null
    if (!manifestDigest) {
      return failBinding(
        'CHALLENGE_BINDING_MISSING',
        'Reviewed manifest is missing orderDigest required to bind to the x402 payment challenge.',
      )
    }
    if (manifestDigest !== challenge.orderDigest) {
      return failBinding(
        'CHALLENGE_BINDING_MISMATCH',
        'Reviewed manifest orderDigest does not match the x402 payment challenge.',
      )
    }
    const purchase =
      manifest.purchase && typeof manifest.purchase === 'object'
        ? (manifest.purchase as Record<string, unknown>)
        : null
    const items = purchase && Array.isArray(purchase.items) ? (purchase.items as Array<Record<string, unknown>>) : []
    if (!purchase || items.length === 0) {
      return failBinding(
        'CHALLENGE_BINDING_MISSING',
        'Reviewed manifest is missing purchase items required to verify payee, asset, and amount.',
      )
    }
    const manifestAsset = typeof purchase.asset === 'string' ? purchase.asset : null
    if (manifestAsset && manifestAsset !== challenge.asset) {
      return failBinding(
        'CHALLENGE_ASSET_MISMATCH',
        'Reviewed purchase manifest asset does not match the x402 payment challenge asset.',
      )
    }
    const matched = items.find((item) => item.payee === challenge.payee)
    if (!matched) {
      return failBinding(
        'CHALLENGE_PAYEE_MISMATCH',
        'Reviewed purchase manifest does not pay the challenged payee address.',
      )
    }
    const totalRaw =
      typeof matched.price === 'string'
        ? matched.price
        : typeof matched.amount === 'string'
          ? matched.amount
          : typeof purchase.total === 'string'
            ? purchase.total
            : null
    if (totalRaw && totalRaw !== challenge.amountUnits) {
      return failBinding(
        'CHALLENGE_AMOUNT_MISMATCH',
        'Reviewed purchase manifest amount does not match the x402 payment challenge amount.',
      )
    }
  }
  return envelope
}

function mapProcurement(row: ProcurementRow, assetSymbols?: Readonly<Record<string, 'XLM' | 'USDC'>>) {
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
    expiresAt: toIso(row.expires_at),
    resolutionNote: row.resolution_note,
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
  }
}

export async function computeSpend(
  sql: SqlLike,
  networkId: string,
  smartAccount: string,
  delegateId: string,
  chain: { account: bigint; delegate: bigint } | null,
  justSettled = 0n,
) {
  // Include any row with settled_at IS NOT NULL so transitioning quarantined -> refused
  // ("Request replacement") NEVER refunds already-settled on-chain spend.
  const rows = await sql<{ amount_units: string | null; delegate_id: string }[]>`
    select amount_units, delegate_id
    from agent_procurements
    where network_id = ${networkId}
      and smart_account = ${smartAccount}
      and (
        settled_at is not null
        or state in ('settled', 'verifying', 'approved', 'quarantined')
      )
      and amount_units is not null
  `
  let account = 0n
  let delegate = 0n
  for (const row of rows) {
    const amount = BigInt(row.amount_units ?? '0')
    account += amount
    if (row.delegate_id === delegateId) delegate += amount
  }
  // A confirmed checkout is already in the contract counters, but is still
  // being evaluated for the first time under the database lock.
  if (chain) {
    if (chain.account - justSettled > account) account = chain.account - justSettled
    if (chain.delegate - justSettled > delegate) delegate = chain.delegate - justSettled
  }
  return { accountSpentUnits: String(account), spentUnits: String(delegate) }
}

export function agentPayRoutes(sql: postgres.Sql, options: AgentPayRouteOptions): Hono {
  const app = new Hono()
  const { scope, checkoutContract, assetSymbols, nativeSac } = options

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })

  app.get('/library', async c => {
    const wallet = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: 'library' })
    if (!wallet) return c.json({ error: 'AUTH_REQUIRED' }, 401)
    if (!options.v4SaCatalog || !options.v4SaEpoch) return c.json({ stems: [] })
    return c.json({ stems: await agentLibrary(sql, wallet, scope.networkId, options.v4SaEpoch, options.v4SaCatalog) })
  })

  app.get('/library/:id/:source', async c => {
    const { id, source } = c.req.param()
    if (!z.uuid().safeParse(id).success || !hex64.safeParse(source).success) return c.notFound()
    const wallet = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: id + ':' + source })
    if (!wallet) return c.json({ error: 'AUTH_REQUIRED' }, 401)
    if (!options.v4SaCatalog || !options.v4SaEpoch) return c.notFound()
    const stems = await agentLibrary(sql, wallet, scope.networkId, options.v4SaEpoch, options.v4SaCatalog, id)
    if (!stems.some(s => s.state === 'approved' && s.source === source && (s.flags & 2) !== 0)) return c.notFound()
    return c.body(checkedOriginal(options.v4SaCatalog, source), 200, { 'Content-Type': 'audio/wav' })
  })

  app.get('/offerings', async (c) => {
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: 'offerings' })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    return c.json({
      networkId: scope.networkId,
      checkoutContract,
      epoch: options.v4SaEpoch ?? scope.epoch,
      offerings: options.v4SaCatalog ? options.v4SaCatalog.offerings() : [],
    })
  })

  app.get('/budget/:smartAccount/:delegateId', async (c) => {
    const smartAccount = c.req.param('smartAccount')
    const delegateId = c.req.param('delegateId')
    if (!StrKey.isValidContract(smartAccount) || !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid smartAccount or delegateId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', {
      resourceId: `${smartAccount}:${delegateId}`,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [account] = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${smartAccount}
    `
    if (!account) return c.json({ error: 'Smart account not found' }, 404)
    const [delegate] = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
      from smart_account_delegates
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    if (!delegate) return c.json({ error: 'Delegate not found' }, 404)
    if (!canCallerAccessDelegate(account, delegate, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized for this smart account.' }, 403)
    }
    const chain = await options.readChainCounters?.(smartAccount, account.asset, delegate.delegate_pubkey)
    if (options.readChainCounters && !chain) return c.json({ error: 'BUDGET_UNAVAILABLE', message: 'Cannot refresh Stellar spending. Showing saved amounts.' }, 503)
    const spent = await computeSpend(sql, scope.networkId, smartAccount, delegateId, chain ?? null)
    const policy = evaluateDelegatePolicy({
      accountStatus: account.status,
      accountExpiresAt: toIso(account.expires_at)!,
      accountBudgetCap: account.budget_cap,
      accountMaxPerOrder: account.max_per_order,
      delegateRole: delegate.role,
      delegateRevokedAt: toIso(delegate.revoked_at),
      delegatePausedAt: toIso(delegate.paused_at),
      delegateExpiresAt: toIso(delegate.expires_at)!,
      delegateBudgetCap: delegate.budget_cap,
      delegateMaxPerOrder: delegate.max_per_order,
      delegateRequiredRightsMask: delegate.required_rights_mask,
      humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
      ...spent,
      requestedAmountUnits: '0',
      requestedRightsMask: delegate.required_rights_mask,
      privateOffer: false,
      rightsEscalation: false,
    })
    return c.json({
      smartAccount,
      delegateId,
      asset: account.asset,
      assetSymbol: resolveAssetSymbol(account.asset, assetSymbols),
      ...spent,
      remainingCapUnits: policy.remainingCapUnits,
      effectiveCapUnits: policy.effectiveCapUnits,
      effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
      requiredRightsMask: delegate.required_rights_mask,
      humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
      paused: Boolean(delegate.paused_at),
      pausedAt: toIso(delegate.paused_at),
      active: policy.allowed && (chain?.active ?? true),
      ...(policy.allowed ? {} : { inactiveReason: policy.reason }),
    })
  })

  app.post('/delegates/:smartAccount/:delegateId/pause', async (c) => {
    const smartAccount = c.req.param('smartAccount')
    const delegateId = c.req.param('delegateId')
    if (!StrKey.isValidContract(smartAccount) || !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid smartAccount or delegateId' }, 400)
    }
    const parsed = pauseSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid pause payload' }, 400)
    const payloadDigest = createHash('sha256')
      .update(`${smartAccount}:${delegateId}:${parsed.data.paused}`)
      .digest('hex')
    const caller = await authenticateCaller(c, sql, scope, 'agent_pause', {
      resourceId: `${smartAccount}:${delegateId}`,
      payloadDigest,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [account] = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${smartAccount}
    `
    if (!account) return c.json({ error: 'Smart account not found' }, 404)
    if (!canOwnerManage(account, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner may pause or resume this delegate.' }, 403)
    }
    const [delegate] = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
      from smart_account_delegates
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    if (!delegate) return c.json({ error: 'Delegate not found' }, 404)
    if (delegate.revoked_at) return c.json({ error: 'DELEGATE_REVOKED', message: 'Cannot resume a revoked delegate.' }, 409)
    const pausedAt = parsed.data.paused ? new Date().toISOString() : null
    await sql`
      update smart_account_delegates
      set paused_at = ${pausedAt}
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    return c.json({
      smartAccount,
      delegateId,
      paused: parsed.data.paused,
      pausedAt,
      active: !parsed.data.paused && Date.parse(toIso(delegate.expires_at)!) > Date.now(),
    })
  })

  app.get('/procurements', async (c) => {
    const smartAccount = c.req.query('smartAccount')
    const delegateId = c.req.query('delegateId')
    if (smartAccount !== undefined && !StrKey.isValidContract(smartAccount)) {
      return c.json({ error: 'Invalid smartAccount filter' }, 400)
    }
    if (delegateId !== undefined && !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid delegateId filter' }, 400)
    }
    const caller = await authenticateCaller(
      c,
      sql,
      scope,
      'agent_read',
      smartAccount ? { resourceId: smartAccount } : {},
    )
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    if (smartAccount) {
      const [account] = await sql<SmartAccountRow[]>`
        select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
        from campaign_smart_accounts
        where network_id = ${scope.networkId} and contract_id = ${smartAccount}
      `
      if (!account) return c.json({ error: 'Smart account not found' }, 404)
      if (!canOwnerManage(account, caller)) {
        return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized for this smart account.' }, 403)
      }
    }
    const rows =
      smartAccount && delegateId
        ? await sql<ProcurementRow[]>`
            select p.* from agent_procurements p
            join campaign_smart_accounts sa on sa.contract_id = p.smart_account
            where p.network_id = ${scope.networkId}
              and sa.owner_wallet = ${caller}
              and p.smart_account = ${smartAccount}
              and p.delegate_id = ${delegateId}
            order by p.created_at desc
            limit 100
          `
        : smartAccount
          ? await sql<ProcurementRow[]>`
              select p.* from agent_procurements p
              join campaign_smart_accounts sa on sa.contract_id = p.smart_account
              where p.network_id = ${scope.networkId}
                and sa.owner_wallet = ${caller}
                and p.smart_account = ${smartAccount}
              order by p.created_at desc
              limit 100
            `
          : await sql<ProcurementRow[]>`
              select p.* from agent_procurements p
              join campaign_smart_accounts sa on sa.contract_id = p.smart_account
              where p.network_id = ${scope.networkId}
                and sa.owner_wallet = ${caller}
              order by p.created_at desc
              limit 100
            `
    return c.json({
      networkId: scope.networkId,
      procurements: rows.map((r) => mapProcurement(r, assetSymbols)),
    })
  })

  app.get('/procurements/:procurementId', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: procurementId })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [row] = await sql<(ProcurementRow & { owner_wallet: string | null })[]>`
      select p.*, sa.owner_wallet
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!row) return c.json({ error: 'Procurement not found' }, 404)
    if (row.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller does not own this procurement.' }, 403)
    }
    return c.json(mapProcurement(row, assetSymbols))
  })

  app.post('/procurements/:procurementId/verify', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', { resourceId: procurementId })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [row] = await sql<(ProcurementRow & {
      owner_wallet: string | null
      root_pubkey_hex: string
      account_expires_at: Date | string
      delegate_pubkey: string
    })[]>`
      select p.*, sa.owner_wallet, sa.root_pubkey_hex, sa.expires_at as account_expires_at, d.delegate_pubkey
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      join smart_account_delegates d on d.id = p.delegate_id
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!row) return c.json({ error: 'Procurement not found' }, 404)
    if (row.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller does not own this procurement.' }, 403)
    }
    if (row.state === 'approved') {
      return c.json({ ...mapProcurement(row, assetSymbols), overall: 'pass', exitCode: 0 })
    }
    if (row.state === 'quarantined') return c.json(mapProcurement(row, assetSymbols), 422)
    if (row.state === 'refused') return c.json({ error: 'PROCUREMENT_REFUSED' }, 409)
    if (!row.tx_hash) {
      return c.json({ error: 'NO_SETTLEMENT_TX', message: 'Procurement has no settled transaction hash.' }, 409)
    }
    const challenge = decodeJsonb<X402Challenge>(row.challenge_json)
    if (!challenge || !options.getReceiptBundle || !options.verifyDeliverableFromReceipt) {
      return c.json({ error: 'RECEIPT_VERIFIER_UNAVAILABLE', message: 'Receipt verifier is not configured.' }, 503)
    }
    const receipt = await options.getReceiptBundle(row.tx_hash)
    if (receipt.state === 'blocked' || receipt.state === 'rejected') {
      const reviewResult: ReviewReportEnvelope = {
        overall: 'fail',
        exitCode: 1,
        findings: [{ check: 'settlement', code: 'RECEIPT_BLOCKED', status: 'fail', detail: receipt.reason ?? 'Receipt collector rejected the transaction.' }],
        raw: { schema: 'stemproof/review/2', overall: 'fail', checks: [{ check: 'settlement', code: 'RECEIPT_BLOCKED', status: 'fail', detail: receipt.reason ?? 'Receipt collector rejected the transaction.' }] },
      }
      await sql`
        update agent_procurements
        set state = 'quarantined', verification_overall = 'fail',
            verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
            updated_at = ${new Date().toISOString()}
        where network_id = ${scope.networkId} and procurement_id = ${procurementId}
      `
      return c.json({ ...mapProcurement(row, assetSymbols), state: 'quarantined', overall: 'fail', exitCode: 1, findings: reviewResult.findings, verificationReport: reviewResult.raw }, 422)
    }
    if (receipt.state !== 'available' || !receipt.bundle) {
      return c.json({
        procurementId,
        state: 'verifying',
        receiptState: receipt.state,
        txHash: row.tx_hash,
        message: 'Payment received on Stellar Testnet. Confirming your final receipt (usually takes 1 to 5 minutes). This page updates automatically.',
      }, 202)
    }
    const reviewResult = await options.verifyDeliverableFromReceipt({
      txHash: row.tx_hash,
      orderId: challenge.orderDigest,
      bundle: receipt.bundle,
      ...(receipt.ledger ? { ledger: receipt.ledger } : {}),
      stemId: row.stem_id ?? '',
      smartAccount: row.smart_account,
      delegatePubkey: row.delegate_pubkey,
      rootPubkeyHex: row.root_pubkey_hex,
      accountExpiresAt: toIso(row.account_expires_at)!,
      challenge,
    })
    const approved = reviewResult.overall === 'pass' && reviewResult.exitCode === 0
    const finalState = approved ? 'approved' : 'quarantined'
    await sql`
      update agent_procurements
      set state = ${finalState}, verification_overall = ${reviewResult.overall},
          verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
          updated_at = ${new Date().toISOString()}
      where network_id = ${scope.networkId} and procurement_id = ${procurementId}
    `
    return c.json({
      procurementId,
      state: finalState,
      overall: reviewResult.overall,
      exitCode: reviewResult.exitCode,
      findings: reviewResult.findings,
      verificationReport: reviewResult.raw,
      txHash: row.tx_hash,
      stemId: row.stem_id,
      asset: row.asset,
      assetSymbol: resolveAssetSymbol(row.asset, assetSymbols),
      amountUnits: row.amount_units,
    }, approved ? 200 : 422)
  })

  app.post('/procurements/:procurementId/decision', async (c) => {
    const procurementId = c.req.param('procurementId')
    if (!z.uuid().safeParse(procurementId).success) {
      return c.json({ error: 'Invalid procurementId' }, 400)
    }
    const parsed = decisionSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: 'Invalid decision payload' }, 400)
    }
    const payloadDigest = createHash('sha256')
      .update(`${procurementId}:${parsed.data.decision}:${parsed.data.note ?? ''}`)
      .digest('hex')
    const caller = await authenticateCaller(c, sql, scope, 'agent_decision', {
      resourceId: procurementId,
      payloadDigest,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    const [row] = await sql<(ProcurementRow & { owner_wallet: string | null })[]>`
      select p.*, sa.owner_wallet
      from agent_procurements p
      join campaign_smart_accounts sa on sa.contract_id = p.smart_account
      where p.network_id = ${scope.networkId} and p.procurement_id = ${procurementId}
    `
    if (!row) return c.json({ error: 'Procurement not found' }, 404)
    if (row.owner_wallet !== caller) {
      return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner can decide on this procurement.' }, 403)
    }
    if (!['quarantined', 'awaiting_human', 'challenged'].includes(row.state)) {
      return c.json({ error: `Cannot record decision in state ${row.state}` }, 409)
    }
    const note = parsed.data.note?.trim() || (
      parsed.data.decision === 'hold'
        ? 'Held in quarantine by operator'
        : parsed.data.decision === 'request_replacement'
          ? 'Replacement requested from musician'
          : 'Refused by operator'
    )
    const nextState = parsed.data.decision === 'hold' && row.state === 'quarantined' ? 'quarantined' : 'refused'
    const nowIso = new Date().toISOString()
    // Preserve settled_at unchanged so settled spend remains counted against campaign cap.
    await sql`
      update agent_procurements
      set state = ${nextState}, resolution_note = ${note}, updated_at = ${nowIso}
      where network_id = ${scope.networkId} and procurement_id = ${procurementId}
    `
    return c.json({
      procurementId,
      state: nextState,
      decision: parsed.data.decision,
      resolutionNote: note,
      updatedAt: nowIso,
    })
  })

  app.post('/procure', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = procureRequestSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid procurement request payload' }, 400)
    }
    const req = parsed.data
    if (req.networkId && req.networkId !== scope.networkId) {
      return c.json({ error: 'NETWORK_MISMATCH', message: 'Request network does not match this environment.' }, 403)
    }
    const proofHeader = c.req.header('X-Payment-Proof')
    const payloadHash = computePayloadHash(req)
    const caller = await authenticateCaller(c, sql, scope, 'agent_procure', {
      resourceId: `${req.smartAccount}:${req.delegateId}:${req.idempotencyKey}`,
      payloadDigest: payloadHash,
    })
    if (!caller) return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)

    if (req.items && !proofHeader) {
      const lines = req.items
      const grants = lines.map(line => options.v4SaCatalog?.findById(line.source)?.grant)
      if (lines[0]!.payee !== req.payee || new Set(lines.map(l => l.source)).size !== lines.length ||
          lines.reduce((sum, line) => sum + BigInt(line.price), 0n) !== BigInt(req.amountUnits) ||
          lines.some((line, i) => grants[i]?.payee !== line.payee || grants[i]?.minPrice !== line.price || grants[i]?.asset !== req.asset) ||
          grants.reduce((mask, g) => mask & (g?.allowedFlags ?? 0), 1023) !== req.requiredRightsMask)
        return c.json({ error: 'Catalog terms changed. Refresh the mix before paying.' }, 409)
    }

    // Pre-fetch all external RPC checks OUTSIDE the Postgres transaction and advisory lock.
    const [preAccount] = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${req.smartAccount}
    `
    if (!preAccount) return c.json({ error: 'SMART_ACCOUNT_NOT_FOUND' }, 404)
    const [preDelegate] = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
      from smart_account_delegates
      where id = ${req.delegateId} and smart_account = ${req.smartAccount}
    `
    if (!preDelegate) return c.json({ error: 'DELEGATE_NOT_FOUND' }, 404)
    if (!canCallerAccessDelegate(preAccount, preDelegate, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Caller is not authorized to spend from this delegate.' }, 403)
    }
    if (preAccount.asset !== req.asset) {
      return c.json({ error: 'ASSET_MISMATCH', message: 'Asset does not match campaign smart account asset.' }, 400)
    }

    const chain = await options.readChainCounters?.(req.smartAccount, req.asset, preDelegate.delegate_pubkey)
    if (options.readChainCounters && !chain) return c.json({ error: 'BUDGET_UNAVAILABLE', message: 'Cannot confirm Stellar spending. Refresh before paying.' }, 503)
    const onChainDelegateActive = chain?.active ?? true

    let preParsedProof: z.infer<typeof paymentProofSchema> | null = null
    let preVerifiedHook: { ok: boolean; certified?: boolean; kind?: 'checkout_v4' | 'transfer'; error?: string } | null = null
    if (proofHeader && options.verifySettlementProof) {
      preParsedProof = parsePaymentProofHeader(proofHeader)
      if (!preParsedProof) {
        return c.json({ error: 'INVALID_PAYMENT_PROOF', message: 'Malformed X-Payment-Proof header.' }, 400)
      }
      const [preExisting] = await sql<{ state: string; challenge_json: X402Challenge | string | null }[]>`
        select state, challenge_json from agent_procurements
        where network_id = ${scope.networkId} and idempotency_key = ${req.idempotencyKey}
      `
      const preChallenge = decodeJsonb<X402Challenge>(preExisting?.challenge_json)
      if (preExisting && preExisting.state === 'challenged' && preChallenge) {
        if (preParsedProof.profile !== preChallenge.epoch) {
          return c.json({ error: 'PROFILE_MISMATCH', message: 'Payment proof profile does not match challenge epoch.' }, 403)
        }
        preVerifiedHook = await options.verifySettlementProof(
          preParsedProof,
          preChallenge,
          req.smartAccount,
          preDelegate.delegate_pubkey,
        )
      }
    }

    // Serialize only fast in-DB checks, cap enforcement, challenge creation, and settlement binding.
    const txResult = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`${scope.networkId}:${req.smartAccount}`}))`

      const [account] = await tx<SmartAccountRow[]>`
        select contract_id, network_id, owner_wallet, asset, budget_cap, max_per_order, expires_at, status
        from campaign_smart_accounts
        where network_id = ${scope.networkId} and contract_id = ${req.smartAccount}
      `
      if (!account) return { status: 404 as const, body: { error: 'SMART_ACCOUNT_NOT_FOUND' } }
      const [delegate] = await tx<DelegateRow[]>`
        select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
               required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at
        from smart_account_delegates
        where id = ${req.delegateId} and smart_account = ${req.smartAccount}
      `
      if (!delegate) return { status: 404 as const, body: { error: 'DELEGATE_NOT_FOUND' } }
      if (!canCallerAccessDelegate(account, delegate, caller)) {
        return {
          status: 403 as const,
          body: { error: 'FORBIDDEN', message: 'Caller is not authorized to spend from this delegate.' },
        }
      }
      if (account.asset !== req.asset) {
        return {
          status: 400 as const,
          body: { error: 'ASSET_MISMATCH', message: 'Asset does not match campaign smart account asset.' },
        }
      }

      const [existing] = await tx<ProcurementRow[]>`
        select * from agent_procurements
        where network_id = ${scope.networkId} and idempotency_key = ${req.idempotencyKey}
      `
      if (existing && existing.payload_hash && existing.payload_hash !== payloadHash) {
        return {
          status: 409 as const,
          body: {
            error: 'IDEMPOTENCY_CONFLICT',
            message: 'Idempotency key was already used with different procurement parameters.',
          },
        }
      }

      if (existing) {
        if (existing.state === 'verifying') {
          return { status: 202 as const, body: { ...mapProcurement(existing, assetSymbols), idempotentReplay: true } }
        }
        if (existing.state === 'approved') {
          return {
            status: 200 as const,
            body: { ...mapProcurement(existing, assetSymbols), overall: 'pass', exitCode: 0, idempotentReplay: true },
          }
        }
        if (existing.state === 'quarantined') {
          return {
            status: 422 as const,
            body: {
              ...mapProcurement(existing, assetSymbols),
              overall: existing.verification_overall ?? 'unknown',
              exitCode: exitCodeForOverall(existing.verification_overall ?? 'unknown'),
              idempotentReplay: true,
            },
          }
        }
        if (existing.state === 'awaiting_human') {
          return {
            status: 409 as const,
            body: {
              code: 'HUMAN_APPROVAL_REQUIRED',
              reason: existing.escalation_reason,
              ...mapProcurement(existing, assetSymbols),
              idempotentReplay: true,
            },
          }
        }
        if (existing.state === 'refused') {
          return { status: 409 as const, body: { error: 'PROCUREMENT_REFUSED', ...mapProcurement(existing, assetSymbols) } }
        }
        const existingChallenge = decodeJsonb<X402Challenge>(existing.challenge_json)
        if (!proofHeader && existing.state === 'challenged' && existingChallenge) {
          return {
            status: 402 as const,
            challengeHeader: canonicalChallenge(existingChallenge),
            body: {
              procurementId: existing.procurement_id,
              state: 'challenged',
              protocol: X402_PROTOCOL,
              challenge: existingChallenge,
              challengeDigest: existing.challenge_digest,
              assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
              idempotentReplay: true,
            },
          }
        }
      }

      if (!onChainDelegateActive && delegate.revoked_at === null) {
        const procurementId = existing?.procurement_id ?? randomUUID()
        const nowIso = new Date().toISOString()
        if (!existing) {
          const digest = createHash('sha256').update(`revoked:${req.idempotencyKey}`).digest('hex')
          await tx`
            insert into agent_procurements (
              procurement_id, network_id, smart_account, delegate_id, idempotency_key,
              challenge_digest, payload_hash, state, stem_id, asset, amount_units, payee,
              required_rights_mask, private_offer, escalation_reason, updated_at
            ) values (
              ${procurementId}, ${scope.networkId}, ${req.smartAccount}, ${req.delegateId},
              ${req.idempotencyKey}, ${digest}, ${payloadHash}, 'awaiting_human', ${req.stemId},
              ${req.asset}, ${req.amountUnits}, ${req.payee}, ${req.requiredRightsMask},
              ${req.privateOffer}, 'delegate_revoked', ${nowIso}
            )
          `
        }
        return {
          status: 409 as const,
          body: {
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: 'delegate_revoked',
            message: 'Delegate key is no longer active on-chain.',
            procurementId,
            state: 'awaiting_human',
            zeroSpend: true,
          },
        }
      }

      // A confirmed checkout is already reflected in the chain budget. Compare
      // the pre-order amount with local settlements before charging this row.
      const spend = await computeSpend(tx, scope.networkId, req.smartAccount, req.delegateId, chain ?? null,
        preVerifiedHook?.ok && preVerifiedHook.kind === 'checkout_v4' ? BigInt(req.amountUnits) : 0n)
      const policy = evaluateDelegatePolicy({
        accountStatus: account.status,
        accountExpiresAt: toIso(account.expires_at)!,
        accountBudgetCap: account.budget_cap,
        accountMaxPerOrder: account.max_per_order,
        delegateRole: delegate.role,
        delegateRevokedAt: toIso(delegate.revoked_at),
        delegatePausedAt: toIso(delegate.paused_at),
        delegateExpiresAt: toIso(delegate.expires_at)!,
        delegateBudgetCap: delegate.budget_cap,
        delegateMaxPerOrder: req.sessionMaxPerOrder && BigInt(req.sessionMaxPerOrder) < BigInt(delegate.max_per_order)
          ? req.sessionMaxPerOrder : delegate.max_per_order,
        delegateRequiredRightsMask: delegate.required_rights_mask | (req.sessionRequiredRightsMask ?? 0),
        humanApprovalRequiredForPrivate: delegate.human_approval_required_for_private,
        ...spend,
        requestedAmountUnits: req.amountUnits,
        requestedRightsMask: req.requiredRightsMask,
        privateOffer: req.privateOffer,
        rightsEscalation: req.rightsEscalation,
      })

      if (!policy.allowed) {
        const procurementId = existing?.procurement_id ?? randomUUID()
        const challengeDigest =
          existing?.challenge_digest ??
          createHash('sha256')
            .update(`${req.idempotencyKey}:${req.orderDigest}:${policy.reason}`)
            .digest('hex')
        const nowIso = new Date().toISOString()
        if (!existing) {
          await tx`
            insert into agent_procurements (
              procurement_id, network_id, smart_account, delegate_id, idempotency_key,
              challenge_digest, payload_hash, state, stem_id, asset, amount_units, payee,
              required_rights_mask, private_offer, escalation_reason, resolution_note, updated_at
            ) values (
              ${procurementId}, ${scope.networkId}, ${req.smartAccount}, ${req.delegateId},
              ${req.idempotencyKey}, ${challengeDigest}, ${payloadHash}, 'awaiting_human', ${req.stemId},
              ${req.asset}, ${req.amountUnits}, ${req.payee}, ${req.requiredRightsMask},
              ${req.privateOffer}, ${policy.reason}, ${req.escalationNote ?? policy.message}, ${nowIso}
            )
          `
        } else {
          await tx`
            update agent_procurements
            set state = 'awaiting_human', escalation_reason = ${policy.reason},
                resolution_note = ${req.escalationNote ?? policy.message}, updated_at = ${nowIso}
            where network_id = ${scope.networkId} and procurement_id = ${procurementId}
          `
        }
        return {
          status: 409 as const,
          body: {
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: policy.reason,
            message: policy.message,
            procurementId,
            state: 'awaiting_human',
            stemId: req.stemId,
            asset: req.asset,
            assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
            amountUnits: req.amountUnits,
            payee: req.payee,
            requiredRightsMask: req.requiredRightsMask,
            privateOffer: req.privateOffer,
            remainingCapUnits: policy.remainingCapUnits,
            effectiveCapUnits: policy.effectiveCapUnits,
            effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
            zeroSpend: true,
          },
        }
      }

      if (!proofHeader && req.items) {
        const prior = await tx<{ challenge_json: X402Challenge | string; stem_id: string }[]>`
          select challenge_json, stem_id from agent_procurements
          where network_id=${scope.networkId} and smart_account=${req.smartAccount}
            and (tx_hash is not null or (state='challenged' and expires_at>now()))
        `
        const duplicate = prior.some(row => {
          const old = decodeJsonb<X402Challenge>(row.challenge_json)
          return req.items!.some(line => old?.items
            ? old.items.some(previous => previous.source === line.source)
            : options.v4SaCatalog?.findById(line.source)?.title === row.stem_id)
        })
        if (duplicate) return { status: 409 as const, body: { error: 'A recording was already purchased or has a pending checkout. Check Library before paying again.' } }
      }
      if (!proofHeader) {
        const procurementId = randomUUID()
        const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString()
        const challenge: X402Challenge = {
          networkId: scope.networkId,
          epoch: options.v4SaEpoch ?? scope.epoch,
          checkout: checkoutContract,
          asset: req.asset,
          amountUnits: req.amountUnits,
          payee: req.payee,
          requiredRightsMask: req.requiredRightsMask,
          orderDigest: req.orderDigest,
        ...(req.items && { items: req.items }),
          expiresAt,
          idempotencyKey: req.idempotencyKey,
        }
        const canonical = canonicalChallenge(challenge)
        const challengeDigest = createHash('sha256').update(canonical).digest('hex')
        await tx`
          insert into agent_procurements (
            procurement_id, network_id, smart_account, delegate_id, idempotency_key,
            challenge_digest, payload_hash, state, stem_id, asset, amount_units, payee,
            required_rights_mask, private_offer, challenge_json, expires_at
          ) values (
            ${procurementId}, ${scope.networkId}, ${req.smartAccount}, ${req.delegateId},
            ${req.idempotencyKey}, ${challengeDigest}, ${payloadHash}, 'challenged', ${req.stemId},
            ${req.asset}, ${req.amountUnits}, ${req.payee}, ${req.requiredRightsMask},
            ${req.privateOffer}, ${canonical}::text::jsonb, ${expiresAt}
          )
        `
        return {
          status: 402 as const,
          challengeHeader: canonical,
          body: {
            procurementId,
            state: 'challenged',
            protocol: X402_PROTOCOL,
            challenge,
            challengeDigest,
            assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
            remainingCapUnits: policy.remainingCapUnits,
            effectiveCapUnits: policy.effectiveCapUnits,
            effectiveMaxPerOrderUnits: policy.effectiveMaxPerOrderUnits,
          },
        }
      }

      const challenged = existing ? decodeJsonb<X402Challenge>(existing.challenge_json) : null
      if (!existing || existing.state !== 'challenged' || !challenged) {
        return {
          status: 400 as const,
          body: {
            error: 'CHALLENGE_REQUIRED',
            message: 'Request an HTTP 402 payment challenge before submitting X-Payment-Proof.',
          },
        }
      }
      const proof = parsePaymentProofHeader(proofHeader)
      if (!proof) {
        return {
          status: 400 as const,
          body: { error: 'INVALID_PAYMENT_PROOF', message: 'Malformed X-Payment-Proof header.' },
        }
      }
      if (proof.profile !== challenged.epoch) {
        return {
          status: 403 as const,
          body: { error: 'PROFILE_MISMATCH', message: 'Payment proof profile does not match challenge epoch.' },
        }
      }
      if (existing.expires_at && Date.parse(toIso(existing.expires_at)!) <= Date.now() &&
          !(preVerifiedHook?.ok && preVerifiedHook.certified)) {
        // Never invalidate a challenged row while its certified archive proof is pending.
        if (options.getReceiptBundle && options.verifySettlementProof && !preVerifiedHook?.ok)
          return { status: 409 as const, body: { error: 'CERTIFICATE_REQUIRED', procurementId: existing.procurement_id } }
        await tx`
          update agent_procurements
          set state = 'refused', resolution_note = 'Payment challenge expired before settlement', updated_at = ${new Date().toISOString()}
          where network_id = ${scope.networkId} and procurement_id = ${existing.procurement_id}
        `
        return { status: 410 as const, body: { error: 'CHALLENGE_EXPIRED', procurementId: existing.procurement_id } }
      }

      const dup = await tx<{ procurement_id: string }[]>`
        select procurement_id from agent_procurements
        where network_id = ${scope.networkId} and tx_hash = ${proof.txHash}
          and procurement_id <> ${existing.procurement_id}
      `
      if (dup.length > 0) {
        return {
          status: 409 as const,
          body: { error: 'DUPLICATE_TX_HASH', message: 'Transaction hash is already bound to another procurement.' },
        }
      }

      if (options.verifySettlementProof) {
        if (!preVerifiedHook || !preVerifiedHook.ok) {
          return {
            status: 402 as const,
            body: { error: 'SETTLEMENT_UNVERIFIED', message: preVerifiedHook?.error ?? 'Settlement proof rejected.' },
          }
        }
      } else {
        // Production fallback: require BOTH an available receipt bundle AND a matching
        // verified license_orders record bound to challenge orderDigest, asset, amountUnits, payee, and payer.
        const observed = await tx<{ hash: string }[]>`
          select hash from receipt_jobs
          where profile = ${proof.profile} and hash = ${proof.txHash} and state = 'available'
        `
        const matchedOrders = await tx<{
          order_id: string
          payer_wallet: string
          order_digest: string
          settlement_asset: string | null
          total_stroops: string
          item_payouts: unknown
        }[]>`
          select order_id, payer_wallet, order_digest, settlement_asset, total_stroops, item_payouts
          from license_orders
          where network_id = ${scope.networkId}
            and tx_hash = ${proof.txHash}
            and order_id = ${proof.orderId}
        `
        const ord = matchedOrders[0]
        const orderAsset = ord?.settlement_asset ?? nativeSac ?? null
        const payouts = ord && Array.isArray(ord.item_payouts) ? (ord.item_payouts as Array<Record<string, unknown>>) : []
        const paysChallengedPayee = payouts.some(
          (item) => item && typeof item === 'object' && (item.payee === challenged.payee || item.recipient === challenged.payee),
        )
        const matchesPayer = Boolean(
          ord && (ord.payer_wallet === req.smartAccount || (account.owner_wallet && ord.payer_wallet === account.owner_wallet)),
        )
        const bindsChallenge = Boolean(
          observed.length > 0 &&
          ord &&
          orderAsset !== null &&
          orderAsset === challenged.asset &&
          ord.order_digest === challenged.orderDigest &&
          ord.total_stroops === challenged.amountUnits &&
          paysChallengedPayee &&
          matchesPayer,
        )
        if (!bindsChallenge) {
          return {
            status: 402 as const,
            body: {
              error: 'SETTLEMENT_UNVERIFIED',
              message: 'Settlement transaction does not match an available receipt bound to this challenge.',
            },
          }
        }
      }

      const settledAt = new Date().toISOString()
      await tx`
        update agent_procurements
        set state = 'verifying', tx_hash = ${proof.txHash}, settled_at = ${settledAt}, updated_at = ${settledAt}
        where network_id = ${scope.networkId} and procurement_id = ${existing.procurement_id}
      `

      return {
        proceedToVerify: true as const,
        procurementId: existing.procurement_id,
        challenge: challenged,
        txHash: proof.txHash,
        remainingBefore: policy.remainingCapUnits,
        effectiveCapUnits: policy.effectiveCapUnits,
      }
    })

    if (!txResult.proceedToVerify || !txResult.challenge || !txResult.procurementId || !txResult.remainingBefore || !txResult.txHash || !txResult.effectiveCapUnits) {
      if ('challengeHeader' in txResult && txResult.challengeHeader) {
        c.header('X-Payment-Protocol', X402_PROTOCOL)
        c.header('X-Payment-MPP', MPP_COMPAT_HEADER)
        c.header('X-Payment-Challenge', txResult.challengeHeader)
      }
      return c.json(txResult.body ?? { error: 'INTERNAL_ERROR' }, txResult.status ?? 500)
    }

    const { challenge, procurementId, remainingBefore, txHash, effectiveCapUnits } = txResult

    const remainingAfter =
      BigInt(remainingBefore) > BigInt(req.amountUnits)
        ? BigInt(remainingBefore) - BigInt(req.amountUnits)
        : 0n

    // When a real v4-sa checkout_v4 transaction settles without pre-attached WAV/receipt
    // bytes, register it with the real SCP receipt collector and enter honest `verifying`
    // state until the Testnet History Archive checkpoint lands (never fake approval).
    if (
      !req.deliverable &&
      preVerifiedHook?.kind === 'checkout_v4' &&
      options.registerReceipt &&
      options.getReceiptBundle &&
      options.verifyDeliverableFromReceipt
    ) {
      const reg = await options.registerReceipt(txHash).catch(() => ({ state: 'pending_rpc' }))
      const receipt = await options.getReceiptBundle(txHash).catch(() => ({ state: reg.state, bundle: undefined as Buffer | undefined, ledger: undefined as number | undefined }))
      if (receipt.state !== 'available' || !receipt.bundle) {
        return c.json(
          {
            procurementId,
            state: 'verifying',
            receiptState: receipt.state,
            txHash,
            stemId: req.stemId,
            asset: req.asset,
            assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
            amountUnits: req.amountUnits,
            remainingCapUnits: remainingAfter.toString(),
            effectiveCapUnits,
            message: 'Payment confirmed on Stellar Testnet. Finishing your final receipt (usually takes 1 to 5 minutes) — you can leave this page open and it will update automatically.',
          },
          202,
        )
      }
      const [acctMeta] = await sql<{ root_pubkey_hex: string; expires_at: Date | string; delegate_pubkey: string }[]>`
        select sa.root_pubkey_hex, sa.expires_at, d.delegate_pubkey
        from campaign_smart_accounts sa
        join smart_account_delegates d on d.smart_account = sa.contract_id
        where sa.contract_id = ${req.smartAccount} and d.id = ${req.delegateId}
      `
      if (acctMeta) {
        const receiptReview = await options.verifyDeliverableFromReceipt({
          txHash,
          orderId: challenge.orderDigest,
          bundle: receipt.bundle,
          ...(receipt.ledger ? { ledger: receipt.ledger } : {}),
          stemId: req.stemId,
          smartAccount: req.smartAccount,
          delegatePubkey: acctMeta.delegate_pubkey,
          rootPubkeyHex: acctMeta.root_pubkey_hex,
          accountExpiresAt: toIso(acctMeta.expires_at)!,
          challenge,
        })
        const ok = receiptReview.overall === 'pass' && receiptReview.exitCode === 0
        const nextState = ok ? 'approved' : 'quarantined'
        await sql`
          update agent_procurements
          set state = ${nextState}, verification_overall = ${receiptReview.overall},
              verification_report = ${JSON.stringify(receiptReview.raw)}::text::jsonb,
              updated_at = ${new Date().toISOString()}
          where network_id = ${scope.networkId} and procurement_id = ${procurementId}
        `
        return c.json(
          {
            procurementId,
            state: nextState,
            overall: receiptReview.overall,
            exitCode: receiptReview.exitCode,
            findings: receiptReview.findings,
            verificationReport: receiptReview.raw,
            txHash,
            stemId: req.stemId,
            asset: req.asset,
            assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
            amountUnits: req.amountUnits,
            remainingCapUnits: remainingAfter.toString(),
            effectiveCapUnits,
          },
          ok ? 200 : 422,
        )
      }
    }

    let reviewResult: ReviewReportEnvelope
    try {
      reviewResult = options.verifyDeliverable
        ? await options.verifyDeliverable(req.deliverable, challenge)
        : await defaultVerifyDeliverable(req.deliverable, challenge)
    } catch (err) {
      reviewResult = {
        overall: 'fail',
        exitCode: 1,
        findings: [
          {
            check: 'verifier',
            code: 'VERIFIER_ERROR',
            status: 'fail',
            detail: err instanceof Error ? err.message : 'Offline verifier rejected the deliverable.',
          },
        ],
        raw: {
          schema: 'stemproof/review/2',
          overall: 'fail',
          checks: [
            {
              check: 'verifier',
              code: 'VERIFIER_ERROR',
              status: 'fail',
              detail: err instanceof Error ? err.message : 'Offline verifier rejected the deliverable.',
            },
          ],
        },
      }
    }

    const approved = reviewResult.overall === 'pass' && reviewResult.exitCode === 0
    const finalState = approved ? 'approved' : 'quarantined'
    const finishedAt = new Date().toISOString()
    await sql`
      update agent_procurements
      set state = ${finalState},
          verification_overall = ${reviewResult.overall},
          verification_report = ${JSON.stringify(reviewResult.raw)}::text::jsonb,
          updated_at = ${finishedAt}
      where network_id = ${scope.networkId} and procurement_id = ${procurementId}
    `

    return c.json(
      {
        procurementId,
        state: finalState,
        overall: reviewResult.overall,
        exitCode: reviewResult.exitCode,
        findings: reviewResult.findings,
        verificationReport: reviewResult.raw,
        txHash,
        stemId: req.stemId,
        asset: req.asset,
        assetSymbol: resolveAssetSymbol(req.asset, assetSymbols),
        amountUnits: req.amountUnits,
        remainingCapUnits: remainingAfter.toString(),
        effectiveCapUnits,
      },
      approved ? 200 : 422,
    )
  })

  return app
}
