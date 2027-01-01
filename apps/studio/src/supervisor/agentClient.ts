import { db } from '../orders/db'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { TESTNET_USDC } from '../../../../packages/stellar/src/assets'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { PreBroadcastError } from '../../../../packages/stellar/src/smartAccountAuth'

export { PreBroadcastError }

export function isPreBroadcastError(err: unknown): err is PreBroadcastError {
  return err instanceof Error && 'preBroadcast' in err && (err as { preBroadcast?: unknown }).preBroadcast === true
}

export interface PendingCheckout {
  procurementId: string
  smartAccount: string
  delegateId: string
  stemId: string | null
  asset: string | null
  assetSymbol: 'XLM' | 'USDC'
  amountUnits: string | null
  sources: string[]
  expiresAt: string
  createdAt: string
}

export const X402_PROTOCOL = 'x402-stellar/1'
const AGENT_PAY_BASE = '/api/v4/agent-pay/'

export type AgentFetch = (url: string, init?: RequestInit) => Promise<Response>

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

export interface X402PaymentProof {
  txHash: string
  profile: string
  orderId: string
}

export interface ReviewFinding {
  check?: string
  code?: string
  status?: string
  detail?: string
  message?: string
}

export interface ProcurementRecord {
  reviewItems?: X402Challenge['items'] | null
  procurementId: string
  networkId: string
  smartAccount: string
  delegateId: string
  idempotencyKey: string
  challengeDigest: string
  state: 'challenged' | 'awaiting_human' | 'settled' | 'verifying' | 'approved' | 'quarantined' | 'refused'
  verificationOverall: 'pass' | 'fail' | 'unknown' | null
  exitCode: 0 | 1 | 2 | null
  verificationReport: Record<string, unknown> | null
  stemId: string | null
  asset: string | null
  assetSymbol?: 'XLM' | 'USDC'
  amountUnits: string | null
  payee: string | null
  requiredRightsMask: number
  privateOffer: boolean
  escalationReason: EscalationReason | null
  txHash: string | null
  settledAt?: string | null
  challenge: X402Challenge | null
  expiresAt: string | null
  resolutionNote: string | null
  createdAt: string
  updatedAt: string
}

export interface AgentBudgetSummary {
  smartAccount: string
  delegateId: string
  asset: string
  assetSymbol: 'XLM' | 'USDC'
  spentUnits: string
  remainingCapUnits: string
  effectiveCapUnits: string
  effectiveMaxPerOrderUnits: string
  requiredRightsMask: number
  humanApprovalRequiredForPrivate: boolean
  paused: boolean
  pausedAt: string | null
  active: boolean
  inactiveReason?: EscalationReason
}

export function resolveAssetSymbol(assetContractId?: string | null): 'XLM' | 'USDC' {
  if (assetContractId === TESTNET_USDC.contractId) return 'USDC'
  return 'XLM'
}

export class HumanApprovalRequiredError extends Error {
  readonly code = 'HUMAN_APPROVAL_REQUIRED'
  readonly items: X402Challenge['items']
  readonly smartAccount: string | undefined
  readonly reason: EscalationReason
  readonly procurementId: string | undefined
  readonly stemId: string | undefined
  readonly asset: string | undefined
  readonly amountUnits: string | undefined
  readonly payee: string | undefined
  readonly requiredRightsMask: number | undefined
  readonly privateOffer: boolean | undefined
  readonly remainingCapUnits: string | undefined
  readonly zeroSpend: boolean

  constructor(data: {
    message: string
    reason: EscalationReason
    items?: X402Challenge['items']
    smartAccount?: string
    procurementId?: string | undefined
    stemId?: string | undefined
    asset?: string | undefined
    amountUnits?: string | undefined
    payee?: string | undefined
    requiredRightsMask?: number | undefined
    privateOffer?: boolean | undefined
    remainingCapUnits?: string | undefined
    zeroSpend?: boolean | undefined
  }) {
    super(data.message)
    this.name = 'HumanApprovalRequiredError'
    this.items = data.items
    this.smartAccount = data.smartAccount
    this.reason = data.reason
    this.procurementId = data.procurementId
    this.stemId = data.stemId
    this.asset = data.asset
    this.amountUnits = data.amountUnits
    this.payee = data.payee
    this.requiredRightsMask = data.requiredRightsMask
    this.privateOffer = data.privateOffer
    this.remainingCapUnits = data.remainingCapUnits
    this.zeroSpend = data.zeroSpend ?? true
  }
}

export class QuarantinedDeliverableError extends Error {
  readonly procurementId: string
  readonly overall: 'fail' | 'unknown'
  readonly exitCode: 1 | 2
  readonly findings: ReviewFinding[]
  readonly verificationReport: Record<string, unknown>
  readonly txHash: string | undefined
  readonly remainingCapUnits: string | undefined

  constructor(data: {
    message: string
    procurementId: string
    overall: 'fail' | 'unknown'
    exitCode: 1 | 2
    findings: ReviewFinding[]
    verificationReport: Record<string, unknown>
    txHash?: string | undefined
    remainingCapUnits?: string | undefined
  }) {
    super(data.message)
    this.name = 'QuarantinedDeliverableError'
    this.procurementId = data.procurementId
    this.overall = data.overall
    this.exitCode = data.exitCode
    this.findings = data.findings
    this.verificationReport = data.verificationReport
    this.txHash = data.txHash
    this.remainingCapUnits = data.remainingCapUnits
  }
}

export interface V4SaOffering {
  id: string
  title: string
  artistName: string
  slot: number
  frames: number
  channels: number
  agreement: string
  grant: {
    networkId: string
    checkout: string
    nativeSac: string
    asset: string
    slot: number
    musician: string
    payee: string
    source: string
    minPrice: string
    allowedFlags: number
    useCode: 1
    validFrom: string
    validUntil: string
    agreementDigest: string
  }
  grantSignature: string
}

export class VerifyingProcurementError extends Error {
  readonly procurementId: string
  readonly receiptState: string
  readonly txHash: string
  readonly remainingCapUnits: string | undefined

  constructor(data: {
    message: string
    procurementId: string
    receiptState: string
    txHash: string
    remainingCapUnits?: string | undefined
  }) {
    super(data.message)
    this.name = 'VerifyingProcurementError'
    this.procurementId = data.procurementId
    this.receiptState = data.receiptState
    this.txHash = data.txHash
    this.remainingCapUnits = data.remainingCapUnits
  }
}

export async function fetchV4SaOfferings(
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{ checkoutContract: string; epoch: string; offerings: V4SaOffering[] }> {
  const response = await fetchFn(`${AGENT_PAY_BASE}offerings`, { signal })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
    throw new AgentHttpError(
      response.status,
      body?.message || body?.error || `Could not load catalog offerings (HTTP ${response.status}).`,
    )
  }
  return (await response.json()) as { checkoutContract: string; epoch: string; offerings: V4SaOffering[] }
}

export async function verifyProcurementReceipt(
  procurementId: string,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{
  procurementId: string
  state: 'verifying' | 'approved' | 'quarantined'
  receiptState?: string
  overall?: 'pass' | 'fail' | 'unknown'
  exitCode?: 0 | 1 | 2
  findings?: ReviewFinding[]
  verificationReport?: Record<string, unknown>
  txHash?: string
  message?: string
}> {
  const response = await fetchFn(`${AGENT_PAY_BASE}procurements/${encodeURIComponent(procurementId)}/verify`, {
    method: 'POST',
    signal,
  })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (response.status === 202) {
    return {
      procurementId,
      state: 'verifying',
      ...(typeof data.receiptState === 'string' ? { receiptState: data.receiptState } : {}),
      ...(typeof data.txHash === 'string' ? { txHash: data.txHash } : {}),
      ...(typeof data.message === 'string' ? { message: data.message } : {}),
    }
  }
  if (response.status === 200 && data.state === 'approved') {
    return {
      procurementId,
      state: 'approved',
      overall: 'pass',
      exitCode: 0,
      ...(Array.isArray(data.findings) ? { findings: data.findings as ReviewFinding[] } : {}),
      ...(data.verificationReport ? { verificationReport: data.verificationReport as Record<string, unknown> } : {}),
      ...(typeof data.txHash === 'string' ? { txHash: data.txHash } : {}),
    }
  }
  if (response.status === 422) {
    return {
      procurementId,
      state: 'quarantined',
      overall: data.overall === 'fail' ? 'fail' : 'unknown',
      exitCode: data.overall === 'fail' ? 1 : 2,
      ...(Array.isArray(data.findings) ? { findings: data.findings as ReviewFinding[] } : {}),
      ...(data.verificationReport ? { verificationReport: data.verificationReport as Record<string, unknown> } : {}),
      ...(typeof data.txHash === 'string' ? { txHash: data.txHash } : {}),
    }
  }
  throw new AgentHttpError(
    response.status,
    String(data.message ?? data.error ?? `Receipt verification failed (HTTP ${response.status}).`),
  )
}

export class AmbiguousBroadcastError extends Error {
  readonly idempotencyKey: string
  readonly txHash: string | undefined

  constructor(message: string, idempotencyKey: string, txHash?: string | undefined) {
    super(message)
    this.name = 'AmbiguousBroadcastError'
    this.idempotencyKey = idempotencyKey
    this.txHash = txHash
  }
}

const defaultFetch: AgentFetch = (url, init) =>
  fetch(url, { ...init, cache: 'no-store', credentials: 'omit', redirect: 'error' })

export function parseX402ChallengeHeader(headers: Headers): X402Challenge {
  const protocol = headers.get('X-Payment-Protocol')
  if (protocol !== X402_PROTOCOL) {
    throw new Error(`Unsupported payment protocol: ${protocol ?? 'missing'}`)
  }
  const raw = headers.get('X-Payment-Challenge')
  if (!raw) {
    throw new Error('Missing X-Payment-Challenge header on HTTP 402 response.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Malformed JSON in X-Payment-Challenge header.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('X-Payment-Challenge must be a JSON object.')
  }
  const c = parsed as Record<string, unknown>
  const hex64 = /^[a-f0-9]{64}$/
  if (
    typeof c.networkId !== 'string' || !hex64.test(c.networkId) ||
    typeof c.epoch !== 'string' || !c.epoch.trim() ||
    typeof c.checkout !== 'string' || !c.checkout.trim() ||
    typeof c.asset !== 'string' || !c.asset.trim() ||
    typeof c.amountUnits !== 'string' || !/^[1-9]\d*$/.test(c.amountUnits) ||
    typeof c.payee !== 'string' || !c.payee.trim() ||
    typeof c.requiredRightsMask !== 'number' || !Number.isInteger(c.requiredRightsMask) || c.requiredRightsMask < 0 ||
    typeof c.orderDigest !== 'string' || !hex64.test(c.orderDigest) ||
    typeof c.expiresAt !== 'string' || !Number.isFinite(Date.parse(c.expiresAt)) ||
    typeof c.idempotencyKey !== 'string' || !c.idempotencyKey.trim()
  ) {
    throw new Error('X-Payment-Challenge is missing required fields or contains invalid values.')
  }
  return {
    networkId: c.networkId,
    epoch: c.epoch,
    checkout: c.checkout,
    asset: c.asset,
    amountUnits: c.amountUnits,
    payee: c.payee,
    requiredRightsMask: c.requiredRightsMask,
    orderDigest: c.orderDigest,
    ...(Array.isArray(c.items) && { items: c.items }),
    expiresAt: c.expiresAt,
    idempotencyKey: c.idempotencyKey,
  }
}

export function encodeX402PaymentProof(proof: X402PaymentProof): string {
  const json = JSON.stringify({
    txHash: proof.txHash,
    profile: proof.profile,
    orderId: proof.orderId,
  })
  const bytes = new TextEncoder().encode(json)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

export function assertChallengeWithinSession(challenge: X402Challenge, session: AgentSessionRecord, nowMs = Date.now()) {
  if (!session.active) {
    throw new HumanApprovalRequiredError({
      reason: 'delegate_paused',
      message: 'Agent session is paused or revoked.',
      amountUnits: challenge.amountUnits,
      remainingCapUnits: session.remainingCap,
    })
  }
  if (challenge.networkId !== session.networkId) {
    throw new Error('Payment challenge network does not match active agent session.')
  }
  if (Date.parse(session.expiresAt) <= nowMs) {
    throw new HumanApprovalRequiredError({
      reason: 'delegate_expired',
      message: 'Agent session delegate grant has expired.',
      amountUnits: challenge.amountUnits,
      remainingCapUnits: session.remainingCap,
    })
  }
  if (Date.parse(challenge.expiresAt) <= nowMs) {
    throw new Error('Payment challenge has already expired.')
  }
  const amount = BigInt(challenge.amountUnits)
  if (amount > BigInt(session.maxPerOrder)) {
    throw new HumanApprovalRequiredError({
      reason: 'over_per_order_cap',
      message: 'Challenge amount exceeds session max per order.',
      amountUnits: challenge.amountUnits,
      remainingCapUnits: session.remainingCap,
    })
  }
  if (amount > BigInt(session.remainingCap)) {
    throw new HumanApprovalRequiredError({
      reason: 'over_cumulative_cap',
      message: 'Challenge amount exceeds remaining delegated campaign cap.',
      amountUnits: challenge.amountUnits,
      remainingCapUnits: session.remainingCap,
    })
  }
  if (
    session.requiredRightsMask !== 0 &&
    (challenge.requiredRightsMask & session.requiredRightsMask) !== session.requiredRightsMask
  ) {
    throw new HumanApprovalRequiredError({
      reason: 'rights_mask_mismatch',
      message: 'Challenge rights do not satisfy session required rights mask.',
      amountUnits: challenge.amountUnits,
      requiredRightsMask: challenge.requiredRightsMask,
      remainingCapUnits: session.remainingCap,
    })
  }
}

export async function loadAgentSessions(networkId: string = TESTNET.networkId, wallet?: string): Promise<AgentSessionRecord[]> {
  const sessions = await db.agentSessions.where('networkId').equals(networkId).toArray()
  const accounts = await db.smartAccounts.bulkGet(sessions.map(s => s.smartAccount))
  return sessions.filter((s, i) => {
    const account = accounts[i]
    const delegate = account?.delegates.find(d => d.delegatePubkey === s.delegatePubkey)
    return (!account?.ownerWallet || account.ownerWallet === wallet) && (!delegate || delegate.active && !delegate.revokedAt)
  })
}

export async function saveAgentSession(session: AgentSessionRecord): Promise<void> {
  await db.agentSessions.put(session)
}

export async function setAgentSessionActive(sessionId: string, active: boolean): Promise<AgentSessionRecord | undefined> {
  const existing = await db.agentSessions.get(sessionId)
  if (!existing) return undefined
  const next = { ...existing, active }
  await db.agentSessions.put(next)
  return next
}

export async function updateAgentSessionRemainingCap(sessionId: string, remainingCap: string): Promise<void> {
  const existing = await db.agentSessions.get(sessionId)
  if (!existing) return
  await db.agentSessions.put({ ...existing, remainingCap })
}

export class AgentHttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'AgentHttpError'
    this.status = status
  }
}

export async function fetchAgentBudget(
  smartAccount: string,
  delegateId: string,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<AgentBudgetSummary> {
  const response = await fetchFn(
    `${AGENT_PAY_BASE}budget/${encodeURIComponent(smartAccount)}/${encodeURIComponent(delegateId)}`,
    { signal },
  )
  if (response.status === 401) {
    throw new AgentHttpError(401, 'Connect and authenticate your wallet to sync live agent budget.')
  }
  if (response.status === 403) {
    throw new AgentHttpError(403, 'Authenticated wallet does not own this campaign smart account.')
  }
  if (response.status === 404) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new AgentHttpError(404, body?.error ?? 'Smart account or delegate not yet synced on server.')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
    throw new AgentHttpError(
      response.status,
      body?.message || body?.error || `Could not load delegated agent budget (HTTP ${response.status}).`,
    )
  }
  return (await response.json()) as AgentBudgetSummary
}

export async function pauseAgentDelegate(
  smartAccount: string,
  delegateId: string,
  paused: boolean,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{ paused: boolean; pausedAt: string | null; active: boolean }> {
  const response = await fetchFn(
    `${AGENT_PAY_BASE}delegates/${encodeURIComponent(smartAccount)}/${encodeURIComponent(delegateId)}/pause`,
    {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused }),
    },
  )
  if (response.status === 401 || response.status === 403) {
    throw new Error('Only the authenticated smart-account owner can pause or resume this agent server-side.')
  }
  if (!response.ok) {
    throw new Error('Could not update server-side agent pause state.')
  }
  return (await response.json()) as { paused: boolean; pausedAt: string | null; active: boolean }
}

export async function fetchAgentProcurements(
  smartAccount: string,
  delegateId: string | undefined,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<ProcurementRecord[]> {
  const params = new URLSearchParams({ smartAccount })
  if (delegateId) params.set('delegateId', delegateId)
  const response = await fetchFn(`${AGENT_PAY_BASE}procurements?${params.toString()}`, { signal })
  if (!response.ok) {
    throw new AgentHttpError(response.status, 'Could not load procurement audit log.')
  }
  const data = (await response.json()) as { procurements?: ProcurementRecord[] }
  return data.procurements ?? []
}

export async function submitQuarantineDecision(
  procurementId: string,
  decision: 'hold' | 'request_replacement' | 'refuse',
  note: string,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{ state: string; resolutionNote: string }> {
  const response = await fetchFn(`${AGENT_PAY_BASE}procurements/${encodeURIComponent(procurementId)}/decision`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, ...(note.trim() ? { note: note.trim() } : {}) }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
    const detail = body?.message || body?.error
    throw new AgentHttpError(
      response.status,
      detail ? `Could not record decision: ${detail}` : 'Could not record decision for this procurement.',
    )
  }
  return (await response.json()) as { state: string; resolutionNote: string }
}

export async function cancelPendingCheckout(
  input: { procurementId: string; smartAccount: string; note?: string | undefined },
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{ state: string; resolutionNote: string }> {
  const localPending = await db.pendingPayments.get(input.smartAccount)
  if (localPending) {
    throw new Error(
      `A signed transaction is pending recovery for this account (${localPending.proof.txHash.slice(0, 8)}…). Finish recovery in Library instead of canceling.`,
    )
  }
  const result = await submitQuarantineDecision(
    input.procurementId,
    'refuse',
    input.note ?? 'Canceled unpaid checkout',
    signal,
    fetchFn,
  )
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('stemproof-budget-changed'))
  return result
}

export interface ProcureRequest {
  items?: X402Challenge['items']
  session: AgentSessionRecord
  stemId: string
  idempotencyKey: string
  asset: string
  amountUnits: string
  payee: string
  requiredRightsMask: number
  orderDigest: string
  privateOffer?: boolean
  rightsEscalation?: boolean
  escalationNote?: string
  deliverable?: {
    wavBase64: string
    backupBase64?: string
    briefJson: string
    policyJson: string
    validatorsToml: string
  }
}

export interface SettlementResult {
  proof?: X402PaymentProof
  ambiguous?: boolean
  txHash?: string
  error?: string
}

export async function procureStemWithX402(
  input: ProcureRequest,
  settleChallenge: (challenge: X402Challenge, body: string) => Promise<SettlementResult>,
  signal: AbortSignal,
  fetchFn: AgentFetch = defaultFetch,
): Promise<{
  procurementId: string
  state: 'approved'
  overall: 'pass'
  exitCode: 0
  txHash?: string | undefined
  remainingCapUnits: string
  verificationReport: Record<string, unknown>
}> {
  const body = JSON.stringify({
    networkId: input.session.networkId,
    smartAccount: input.session.smartAccount,
    delegateId: input.session.delegateId,
    stemId: input.stemId,
    idempotencyKey: input.idempotencyKey,
    asset: input.asset,
    amountUnits: input.amountUnits,
    payee: input.payee,
    requiredRightsMask: input.requiredRightsMask,
    orderDigest: input.orderDigest,
    items: input.items,
    sessionMaxPerOrder: input.session.maxPerOrder,
    sessionRequiredRightsMask: input.session.requiredRightsMask,
    privateOffer: Boolean(input.privateOffer),
    rightsEscalation: Boolean(input.rightsEscalation),
    ...(input.escalationNote ? { escalationNote: input.escalationNote } : {}),
    ...(input.deliverable ? { deliverable: input.deliverable } : {}),
  })

  // Step 1: Request HTTP 402 challenge (never sends payment proof yet).
  const first = await fetchFn(`${AGENT_PAY_BASE}procure`, {
    method: 'POST',
    body,
    signal,
    headers: { 'Content-Type': 'application/json' },
  })

  if (first.status === 409) {
    const data = (await first.json().catch(() => ({}))) as Record<string, unknown>
    if (data.code === 'HUMAN_APPROVAL_REQUIRED') {
      throw new HumanApprovalRequiredError({
        reason: (data.reason as EscalationReason) ?? 'private_offer',
        items: input.items,
        smartAccount: input.session.smartAccount,
        message: String(data.message ?? 'Human approval is required before any spend.'),
        procurementId: typeof data.procurementId === 'string' ? data.procurementId : undefined,
        stemId: input.stemId,
        asset: input.asset,
        amountUnits: input.amountUnits,
        payee: input.payee,
        requiredRightsMask: input.requiredRightsMask,
        privateOffer: Boolean(input.privateOffer),
        remainingCapUnits: typeof data.remainingCapUnits === 'string' ? data.remainingCapUnits : input.session.remainingCap,
        zeroSpend: true,
      })
    }
    throw new Error(String(data.message ?? data.error ?? 'Procurement conflict.'))
  }

  if (first.status === 202) {
    const data = await first.json()
    throw new VerifyingProcurementError({
      message: 'Payment already submitted. Waiting for the receipt.',
      procurementId: data.procurementId, receiptState: data.receiptState ?? 'pending_rpc', txHash: data.txHash,
    })
  }
  if (first.status === 200) {
    const data = (await first.json()) as Record<string, unknown>
    if (data.state !== 'approved' || data.overall !== 'pass' || data.exitCode !== 0) {
      throw new Error('Missing verified approval.')
    }
    const remaining = String(data.remainingCapUnits ?? input.session.remainingCap)
    await updateAgentSessionRemainingCap(input.session.sessionId, remaining)
    return {
      procurementId: String(data.procurementId),
      state: 'approved',
      overall: 'pass',
      exitCode: 0,
      txHash: typeof data.txHash === 'string' ? data.txHash : undefined,
      remainingCapUnits: remaining,
      verificationReport: (data.verificationReport as Record<string, unknown>) ?? {},
    }
  }

  if (first.status === 422) {
    const data = (await first.json()) as Record<string, unknown>
    throw new QuarantinedDeliverableError({
      message: 'Deliverable failed offline verification and was quarantined.',
      procurementId: String(data.procurementId ?? ''),
      overall: data.overall === 'fail' ? 'fail' : 'unknown',
      exitCode: data.overall === 'fail' ? 1 : 2,
      findings: Array.isArray(data.findings) ? (data.findings as ReviewFinding[]) : [],
      verificationReport: (data.verificationReport as Record<string, unknown>) ?? {},
      txHash: typeof data.txHash === 'string' ? data.txHash : undefined,
    })
  }

  if (first.status !== 402) {
    const data = (await first.json().catch(() => ({}))) as Record<string, unknown>
    throw new Error(String(data.message ?? data.error ?? `Procurement failed (HTTP ${first.status}).`))
  }

  // Step 2: Validate HTTP 402 x402/MPP challenge against local session bounds.
  const challengeBody = (await first.json().catch(() => null)) as Record<string, unknown> | null
  const challengeProcurementId = typeof challengeBody?.procurementId === 'string' && challengeBody.procurementId
    ? challengeBody.procurementId
    : undefined
  const challenge = parseX402ChallengeHeader(first.headers)
  if (challenge.idempotencyKey !== input.idempotencyKey) {
    throw new Error('Challenge idempotency key did not match request.')
  }
  if (challenge.items?.length !== input.items?.length || input.items?.some((line, i) => {
    const actual = challenge.items?.[i]
    return actual?.source !== line.source || actual.price !== line.price || actual.payee !== line.payee
  }) || challenge.orderDigest !== input.orderDigest || challenge.amountUnits !== input.amountUnits ||
      challenge.asset !== input.asset || challenge.payee !== input.payee ||
      challenge.requiredRightsMask !== input.requiredRightsMask) {
    throw new Error('Payment challenge does not match the requested license.')
  }
  assertChallengeWithinSession(challenge, input.session)

  // Step 3: Execute settlement ONCE. Never auto-retry if broadcast outcome is ambiguous.
  let settled: SettlementResult
  try {
    settled = await settleChallenge(challenge, body)
  } catch (err) {
    if (isPreBroadcastError(err)) {
      let releaseSuffix = ''
      if (challengeProcurementId) {
        try {
          await cancelPendingCheckout(
            {
              procurementId: challengeProcurementId,
              smartAccount: input.session.smartAccount,
              note: `Aborted before broadcast: ${err.message.slice(0, 200)}`,
            },
            AbortSignal.timeout(10000),
            fetchFn,
          )
        } catch {
          releaseSuffix = ` Unpaid checkout ${challengeProcurementId.slice(0, 8)}… can be canceled in Library.`
        }
      }
      throw new PreBroadcastError(`${err.message}${releaseSuffix}`)
    }
    if (err instanceof Error) {
      const detail = err.message.trim()
      const message = detail
        ? `Settlement interrupted before confirmation: ${detail}${/[.!?…]$/.test(detail) ? '' : '.'} Check orders before retrying.`
        : 'Settlement interrupted before confirmation. Check orders before retrying.'
      throw new AmbiguousBroadcastError(message, input.idempotencyKey)
    }
    throw new AmbiguousBroadcastError(
      'Settlement outcome is ambiguous. Do not retry automatically; recover the transaction first.',
      input.idempotencyKey,
    )
  }
  if (settled.ambiguous || !settled.proof) {
    throw new AmbiguousBroadcastError(
      settled.error ?? 'Broadcast outcome is ambiguous. Automatic retry is blocked to prevent double spend.',
      input.idempotencyKey,
      settled.txHash,
    )
  }

  // The contract has already debited the campaign, even if receipt collection stalls.
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('stemproof-budget-changed'))
  // Step 4: Bounded single submission with X-Payment-Proof and identical idempotency key.
  const second = await fetchFn(`${AGENT_PAY_BASE}procure`, {
    method: 'POST',
    body,
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Payment-Proof': encodeX402PaymentProof(settled.proof),
    },
  })

  const data = (await second.json().catch(() => ({}))) as Record<string, unknown>
  if (typeof data.remainingCapUnits === 'string') {
    await updateAgentSessionRemainingCap(input.session.sessionId, data.remainingCapUnits)
  }

  if (second.status === 200 && data.state === 'approved' && data.overall === 'pass' && data.exitCode === 0) {
    return {
      procurementId: String(data.procurementId),
      state: 'approved',
      overall: 'pass',
      exitCode: 0,
      txHash: typeof data.txHash === 'string' ? data.txHash : settled.proof.txHash,
      remainingCapUnits: String(data.remainingCapUnits ?? input.session.remainingCap),
      verificationReport: (data.verificationReport as Record<string, unknown>) ?? {},
    }
  }

  if (second.status === 202 && data.state === 'verifying') {
    throw new VerifyingProcurementError({
      message: String(
        data.message ??
          'Payment confirmed on Stellar Testnet. Finishing your final receipt (usually takes 1 to 5 minutes) — this page updates automatically.',
      ),
      procurementId: String(data.procurementId ?? ''),
      receiptState: String(data.receiptState ?? 'pending_rpc'),
      txHash: typeof data.txHash === 'string' ? data.txHash : settled.proof.txHash,
      remainingCapUnits: typeof data.remainingCapUnits === 'string' ? data.remainingCapUnits : undefined,
    })
  }

  if (second.status === 422) {
    throw new QuarantinedDeliverableError({
      message: 'Deliverable failed offline verification and was quarantined.',
      procurementId: String(data.procurementId ?? ''),
      overall: data.overall === 'fail' ? 'fail' : 'unknown',
      exitCode: data.overall === 'fail' ? 1 : 2,
      findings: Array.isArray(data.findings) ? (data.findings as ReviewFinding[]) : [],
      verificationReport: (data.verificationReport as Record<string, unknown>) ?? {},
      txHash: typeof data.txHash === 'string' ? data.txHash : settled.proof.txHash,
      remainingCapUnits: typeof data.remainingCapUnits === 'string' ? data.remainingCapUnits : undefined,
    })
  }

  throw new Error(String(data.message ?? data.error ?? `Settlement confirmation failed (HTTP ${second.status}).`))
}
