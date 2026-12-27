import { readFileSync } from 'node:fs'
import type { Context } from 'hono'
import type postgres from 'postgres'
import type { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { consumeVerifiedNonce, type AuthAction, type ChallengeScope } from './authNonce.ts'
import { studioIdentity } from './studioSync.ts'
import {
  exitCodeForOverall,
  sep53HeaderSchema,
  type procureRequestSchema,
  type ReviewReportEnvelope,
  type SqlLike,
  type X402Challenge,
} from './agentPayPolicy.ts'

let wasmInitialized = false
function ensureWasm() {
  if (wasmInitialized) return
  wasm.initSync({ module: readFileSync(new URL('../../../generated/stemproof_bg.wasm', import.meta.url)) })
  wasmInitialized = true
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
