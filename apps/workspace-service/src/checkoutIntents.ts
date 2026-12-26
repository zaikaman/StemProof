import { randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { z } from 'zod'
import { markerById } from '../../../packages/stellar/src/marker.ts'
import { resolveProfile } from '../../../packages/stellar/src/network.ts'

export const INTENT_STATES = [
  'quoted',
  'reserved',
  'registered',
  'signing',
  'signed',
  'send_started',
  'unknown_outcome',
  'rpc_observed',
  'verified',
  'failed_definitive',
  'expired_unpaid',
  'conflict',
] as const

export type IntentState = (typeof INTENT_STATES)[number]

/**
 * Strictly monotonic transition graph from specs/stellar-2026-dual-network/data-model.md.
 * Only provably unsigned states (quoted, reserved, registered) may cancel to failed_definitive.
 * signing, signed, send_started and unknown_outcome NEVER release the payer lock via timeout alone.
 */
export const ALLOWED_INTENT_TRANSITIONS: Readonly<Record<IntentState, readonly IntentState[]>> = {
  quoted: ['reserved', 'failed_definitive', 'conflict'],
  reserved: ['registered', 'failed_definitive', 'conflict'],
  registered: ['signing', 'send_started', 'failed_definitive', 'conflict'],
  signing: ['signed', 'send_started', 'unknown_outcome', 'rpc_observed', 'verified', 'conflict'],
  signed: ['send_started', 'unknown_outcome', 'rpc_observed', 'verified', 'conflict'],
  send_started: ['unknown_outcome', 'rpc_observed', 'verified', 'expired_unpaid', 'conflict'],
  unknown_outcome: ['rpc_observed', 'verified', 'expired_unpaid', 'conflict'],
  rpc_observed: ['verified', 'conflict'],
  verified: [],
  failed_definitive: [],
  expired_unpaid: [],
  conflict: [],
}

export function canTransitionIntent(from: IntentState, to: IntentState): boolean {
  if (from === to) return true
  return ALLOWED_INTENT_TRANSITIONS[from].includes(to)
}

export type CheckoutIntentRow = {
  intent_id: string
  network_id: string
  deployment_epoch: string
  payer: string
  idempotency_key: string
  order_id: string
  order_digest: string
  expected_tx_hash: string | null
  outer_tx_hash: string | null
  account_sequence: string
  min_time: string | number
  max_time: string | number
  max_fee_stroops: string | number
  total_amount_units: string
  settlement_asset: string
  ordered_stem_ids: string[]
  state: IntentState
  backup_confirmed: boolean
  receipt_registered_at: Date | string | null
  provisional_ledger: number | null
  verified_ledger: number | null
  actual_fee_stroops: string | number | null
  error_code: string | null
  created_at: Date | string
  updated_at: Date | string
}

const hex64 = z.string().regex(/^[a-f0-9]{64}$/)
const positiveIntStr = z.string().regex(/^[1-9]\d{0,18}$/)
const nonNegativeIntStr = z.string().regex(/^(0|[1-9]\d{0,19})$/)
const uuid = z.uuid()

export const createIntentSchema = z
  .strictObject({
    idempotencyKey: z.string().trim().min(1).max(128),
    payer: z.string().min(56).max(56),
    orderId: hex64,
    orderDigest: hex64,
    expectedTxHash: hex64.optional(),
    accountSequence: positiveIntStr,
    minTime: z.number().int().nonnegative(),
    maxTime: z.number().int().positive(),
    maxFeeStroops: positiveIntStr,
    totalAmountUnits: nonNegativeIntStr,
    settlementAsset: z.string().min(1).max(64),
    orderedStemIds: z.array(uuid).min(1).max(16),
    initialState: z.enum(['quoted', 'reserved', 'signing']).optional(),
    backupConfirmed: z.boolean().optional(),
  })
  .refine((v) => v.initialState !== 'signing' || (v.expectedTxHash && v.expectedTxHash === v.idempotencyKey))
  .refine((v) => v.maxTime > v.minTime, 'maxTime must be greater than minTime')
  .refine((v) => new Set(v.orderedStemIds).size === v.orderedStemIds.length, 'Duplicate stem IDs')

export const transitionIntentSchema = z.strictObject({
  state: z.enum(INTENT_STATES),
  expectedTxHash: hex64.optional(),
  backupConfirmed: z.boolean().optional(),
  errorCode: z.string().trim().min(1).max(64).optional(),
})

function isMissingTableError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '42P01')
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505')
}

export function formatIntent(row: CheckoutIntentRow) {
  return {
    intentId: row.intent_id,
    networkId: row.network_id,
    deploymentEpoch: row.deployment_epoch,
    payer: row.payer,
    idempotencyKey: row.idempotency_key,
    orderId: row.order_id,
    orderDigest: row.order_digest,
    expectedTxHash: row.expected_tx_hash,
    outerTxHash: row.outer_tx_hash,
    accountSequence: String(row.account_sequence),
    minTime: Number(row.min_time),
    maxTime: Number(row.max_time),
    maxFeeStroops: String(row.max_fee_stroops),
    totalAmountUnits: row.total_amount_units,
    settlementAsset: row.settlement_asset,
    orderedStemIds: Array.isArray(row.ordered_stem_ids) ? row.ordered_stem_ids : [],
    state: row.state,
    backupConfirmed: Boolean(row.backup_confirmed),
    receiptRegisteredAt:
      row.receipt_registered_at instanceof Date
        ? row.receipt_registered_at.toISOString()
        : row.receipt_registered_at,
    provisionalLedger: row.provisional_ledger === null ? null : Number(row.provisional_ledger),
    verifiedLedger: row.verified_ledger === null ? null : Number(row.verified_ledger),
    actualFeeStroops: row.actual_fee_stroops === null ? null : String(row.actual_fee_stroops),
    errorCode: row.error_code,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }
}

export type CreateIntentResult =
  | { status: 'created' | 'existing'; intent: CheckoutIntentRow }
  | { status: 'active_conflict' | 'order_conflict' }

// A declined wallet prompt or a lost response can leave signing unresolved.
// Time only schedules a probe. Require an absent persistent marker at a
// verified ledger strictly beyond maxTime, even across deployment epochs.
export async function reconcileExpiredIntent(sql: postgres.Sql, networkId: string, payer: string) {
  const [row] = await sql<CheckoutIntentRow[]>`
    select * from checkout_intents
    where network_id=${networkId} and payer=${payer}
      and state in ('signing','signed','send_started','unknown_outcome')
      and max_time < ${Math.floor(Date.now() / 1000)}
  `
  if (!row) return false
  const profile = resolveProfile(row.deployment_epoch)
  if (profile.networkId !== networkId) return false
  const result = await markerById(profile, payer, row.order_id, row.order_digest)
  if (result.state !== 'absent' || result.closeTime <= Number(row.max_time)) return false
  return sql.begin(async (tx) => {
    const released = await tx`
      update checkout_intents set state='expired_unpaid', updated_at=now()
      where intent_id=${row.intent_id} and state=${row.state} and max_time < ${result.closeTime}
      returning intent_id
    `
    if (!released.length) return false
    await tx`update pilot_exposure_ledger set status='released'
      where intent_id=${row.intent_id} and status='reserved'`
    return true
  })
}

export async function createOrGetIntent(
  sql: postgres.Sql,
  scope: { networkId: string; epoch: string },
  input: z.infer<typeof createIntentSchema>,
): Promise<CreateIntentResult> {
  const existing = await sql<CheckoutIntentRow[]>`
    select * from checkout_intents
    where network_id=${scope.networkId}
      and payer=${input.payer}
      and idempotency_key=${input.idempotencyKey}
  `
  if (existing.length === 1) {
    const row = existing[0]!
    const sameOrder =
      row.deployment_epoch === scope.epoch &&
      row.order_id === input.orderId &&
      row.order_digest === input.orderDigest &&
      (row.expected_tx_hash === null ||
        input.expectedTxHash === undefined ||
        row.expected_tx_hash === input.expectedTxHash) &&
      Array.isArray(row.ordered_stem_ids) &&
      row.ordered_stem_ids.length === input.orderedStemIds.length &&
      row.ordered_stem_ids.every((id, i) => id === input.orderedStemIds[i])
    return sameOrder ? { status: 'existing', intent: row } : { status: 'order_conflict' }
  }
  const intentId = randomUUID()
  const initialState: IntentState = input.initialState ?? 'reserved'
  try {
    const inserted = await sql<CheckoutIntentRow[]>`
      insert into checkout_intents (
        intent_id, network_id, deployment_epoch, payer, idempotency_key,
        order_id, order_digest, expected_tx_hash, account_sequence,
        min_time, max_time, max_fee_stroops, total_amount_units,
        settlement_asset, ordered_stem_ids, state, backup_confirmed
      )
      values (
        ${intentId}, ${scope.networkId}, ${scope.epoch}, ${input.payer}, ${input.idempotencyKey},
        ${input.orderId}, ${input.orderDigest}, ${input.expectedTxHash ?? null}, ${input.accountSequence},
        ${input.minTime}, ${input.maxTime}, ${input.maxFeeStroops}, ${input.totalAmountUnits},
        ${input.settlementAsset}, ${JSON.stringify(input.orderedStemIds)}::text::jsonb,
        ${initialState}, ${Boolean(input.backupConfirmed)}
      )
      returning *
    `
    return { status: 'created', intent: inserted[0]! }
  } catch (error) {
    if (isUniqueViolation(error)) {
      const constraint = (error as { constraint_name?: string; constraint?: string }).constraint_name ??
        (error as { constraint?: string }).constraint ?? ''
      if (constraint.includes('active_payer')) return { status: 'active_conflict' }
      const retry = await sql<CheckoutIntentRow[]>`
        select * from checkout_intents
        where network_id=${scope.networkId}
          and payer=${input.payer}
          and idempotency_key=${input.idempotencyKey}
      `
      if (retry.length === 1) {
        const row = retry[0]!
        return row.order_id === input.orderId && row.order_digest === input.orderDigest
          ? { status: 'existing', intent: row }
          : { status: 'order_conflict' }
      }
      return { status: 'active_conflict' }
    }
    throw error
  }
}

export type TransitionIntentResult =
  | { status: 'updated'; intent: CheckoutIntentRow }
  | { status: 'not_found' | 'invalid_transition' | 'hash_conflict' }

export async function transitionIntent(
  sql: postgres.Sql,
  scope: { networkId: string; epoch: string },
  intentId: string,
  payer: string,
  input: z.infer<typeof transitionIntentSchema>,
): Promise<TransitionIntentResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx<CheckoutIntentRow[]>`
      select * from checkout_intents
      where intent_id=${intentId}
        and network_id=${scope.networkId}
        and deployment_epoch=${scope.epoch}
        and payer=${payer}
      for update
    `
    if (!row) return { status: 'not_found' as const }
    // A wallet signature authorizes the request, never a settlement outcome.
    if (['verified', 'expired_unpaid', 'rpc_observed', 'conflict'].includes(input.state) ||
        !canTransitionIntent(row.state, input.state)) {
      return { status: 'invalid_transition' as const }
    }
    if (
      input.expectedTxHash &&
      row.expected_tx_hash &&
      row.expected_tx_hash !== input.expectedTxHash
    ) {
      return { status: 'hash_conflict' as const }
    }
    const nextExpected = row.expected_tx_hash ?? input.expectedTxHash ?? null
    const registeredAt =
      input.state === 'registered' && !row.receipt_registered_at
        ? new Date()
        : row.receipt_registered_at
    const [updated] = await tx<CheckoutIntentRow[]>`
      update checkout_intents
      set state=${input.state},
          expected_tx_hash=${nextExpected},
          backup_confirmed=${row.backup_confirmed || Boolean(input.backupConfirmed)},
          receipt_registered_at=${registeredAt},
          error_code=${input.errorCode ?? row.error_code},
          updated_at=now()
      where intent_id=${intentId}
      returning *
    `
    return { status: 'updated' as const, intent: updated! }
  })
}

export async function checkOrderAgainstIntent(
  sql: postgres.Sql,
  params: {
    networkId: string
    epoch: string
    payer: string
    orderId: string
    digest: string
    txHash: string
    stemIds: string[]
  },
): Promise<{ matched: false } | { matched: true; conflict: boolean; intentId: string }> {
  try {
    const [row] = await sql<CheckoutIntentRow[]>`
      select * from checkout_intents
      where network_id=${params.networkId}
        and deployment_epoch=${params.epoch}
        and payer=${params.payer}
        and order_id=${params.orderId}
    `
    if (!row) return { matched: false }
    const stemsMatch =
      Array.isArray(row.ordered_stem_ids) &&
      row.ordered_stem_ids.length === params.stemIds.length &&
      row.ordered_stem_ids.every((id, i) => id === params.stemIds[i])
    const hashMatch =
      row.expected_tx_hash === null ||
      row.expected_tx_hash === params.txHash ||
      row.outer_tx_hash === params.txHash
    if (row.order_digest !== params.digest || !stemsMatch || !hashMatch) {
      // An unverified order submission cannot release another payment's lock.
      return { matched: true, conflict: true, intentId: row.intent_id }
    }
    return { matched: true, conflict: false, intentId: row.intent_id }
  } catch (error) {
    if (isMissingTableError(error)) return { matched: false }
    throw error
  }
}

export async function markIntentVerified(
  sql: postgres.Sql,
  params: {
    networkId: string
    epoch: string
    payer: string
    orderId: string
    txHash: string
    ledger: number
  },
): Promise<void> {
  try {
    await sql.begin(async (tx) => {
      const updated = await tx<{ intent_id: string }[]>`
        update checkout_intents
        set state='verified',
            verified_ledger=${params.ledger},
            outer_tx_hash=coalesce(outer_tx_hash, ${params.txHash}),
            updated_at=now()
        where network_id=${params.networkId}
          and deployment_epoch=${params.epoch}
          and payer=${params.payer}
          and order_id=${params.orderId}
          and (expected_tx_hash is null or expected_tx_hash=${params.txHash} or outer_tx_hash=${params.txHash})
          and state in ('quoted','reserved','registered','signing','signed','send_started','unknown_outcome','rpc_observed','verified')
        returning intent_id
      `
      const intentId = updated[0]?.intent_id
      if (intentId) {
        await tx`
          update pilot_exposure_ledger
          set status='settled'
          where intent_id=${intentId} and status='reserved'
        `
      }
    })
  } catch (error) {
    if (isMissingTableError(error)) return
    throw error
  }
}
