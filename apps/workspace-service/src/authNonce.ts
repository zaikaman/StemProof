import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import type { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'

export const AUTH_ACTIONS = [
  'license_request', 'license_inbox', 'license_reply', 'view_key', 'share_view_key', 'zk_proof',
  'list_reports', 'review_reports', 'close_report',
  'report_recording',
  'unlist_stem',
  'update_profile',
  'download_original',
  'create_review',
  'list_reviews',
  'sync_workspace',
  'revoke_review',
  'checkout_intent', 'list_intents',
  'register_pq_key',
  'register_smart_account', 'add_delegate', 'revoke_delegate',
  'agent_read', 'agent_procure', 'agent_decision', 'agent_pause',
] as const

export type AuthAction = (typeof AUTH_ACTIONS)[number]

export const EMPTY_PAYLOAD_DIGEST = createHash('sha256').update('').digest('hex')

const NONCE_TTL_MS = 5 * 60 * 1000

const walletSchema = z.string().refine((value) => StrKey.isValidEd25519PublicKey(value))
const actionSchema = z.enum(AUTH_ACTIONS)
const resourceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^\P{Cc}+$/u)
const hex64Schema = z.string().regex(/^[a-f0-9]{64}$/)
const hexSignatureSchema = z.string().regex(/^[a-f0-9]{128}$/)
const uuidSchema = z.uuid()
const singleLineSchema = z.string().min(1).max(256).regex(/^\P{Cc}+$/u)
const isoUtcSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)

export interface ChallengeScope {
  readonly origin: string
  readonly networkId: string
  readonly epoch: string
}

export interface ChallengeFields {
  readonly origin: string
  readonly network: string
  readonly epoch: string
  readonly wallet: string
  readonly action: AuthAction
  readonly resource: string
  readonly payload: string
  readonly nonceId: string
  readonly nonce: string
  readonly expiresAt: string
}

const nonceRequestSchema = z.strictObject({
  wallet: walletSchema,
  action: actionSchema,
  resourceId: resourceIdSchema,
  payloadDigest: hex64Schema.optional(),
  deploymentEpoch: singleLineSchema.optional(),
})

const consumeNonceSchema = z.strictObject({
  nonceId: uuidSchema,
  wallet: walletSchema,
  action: actionSchema,
  resourceId: resourceIdSchema,
  payloadDigest: hex64Schema.optional(),
  signature: hexSignatureSchema,
})

function formatUtcSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export function buildChallengeMessage(fields: ChallengeFields): string {
  const origin = singleLineSchema.parse(fields.origin)
  const network = hex64Schema.parse(fields.network)
  const epoch = singleLineSchema.parse(fields.epoch)
  const wallet = walletSchema.parse(fields.wallet)
  const action = actionSchema.parse(fields.action)
  const resource = resourceIdSchema.parse(fields.resource)
  const payload = hex64Schema.parse(fields.payload)
  const nonceId = uuidSchema.parse(fields.nonceId)
  const nonce = hex64Schema.parse(fields.nonce)
  const expiresAt = isoUtcSchema.parse(fields.expiresAt)
  return [
    'StemProof: authorize v2',
    `origin=${origin}`,
    `network=${network}`,
    `epoch=${epoch}`,
    `wallet=${wallet}`,
    `action=${action}`,
    `resource=${resource}`,
    `payload=${payload}`,
    `nonceId=${nonceId}`,
    `nonce=${nonce}`,
    `expiresAt=${expiresAt}`,
  ].join('\n')
}

export function verifyChallengeSignature(
  wallet: string,
  message: string,
  signatureHex: string,
): boolean {
  if (!StrKey.isValidEd25519PublicKey(wallet) || !/^[a-f0-9]{128}$/.test(signatureHex)) {
    return false
  }
  try {
    return Keypair.fromPublicKey(wallet).verifyMessage(
      Buffer.from(message, 'utf8'),
      Buffer.from(signatureHex, 'hex'),
    )
  } catch {
    return false
  }
}

export interface CreatedNonce {
  nonceId: string
  nonce: string
  expiresAt: string
  challengeText: string
  origin: string
  network: string
  epoch: string
  payload: string
}

export async function createNonce(
  sql: postgres.Sql,
  input: unknown,
  scope: ChallengeScope,
): Promise<CreatedNonce> {
  const parsed = nonceRequestSchema.parse(input)
  if (parsed.deploymentEpoch !== undefined && parsed.deploymentEpoch !== scope.epoch) {
    throw Error('Deployment epoch mismatch')
  }
  const payload = parsed.payloadDigest ?? EMPTY_PAYLOAD_DIGEST
  const nonceId = randomUUID()
  const nonce = randomBytes(32).toString('hex')
  const expiresAtDate = new Date(Math.floor((Date.now() + NONCE_TTL_MS) / 1000) * 1000)
  const expiresAt = formatUtcSeconds(expiresAtDate)

  await sql`
    insert into action_nonces(
      id, wallet, action, resource_id, nonce, expires_at,
      origin, network_id, deployment_epoch, payload_digest
    )
    values(
      ${nonceId}, ${parsed.wallet}, ${parsed.action}, ${parsed.resourceId}, ${nonce}, ${expiresAtDate.toISOString()},
      ${scope.origin}, ${scope.networkId}, ${scope.epoch}, ${payload}
    )
  `

  const challengeText = buildChallengeMessage({
    origin: scope.origin,
    network: scope.networkId,
    epoch: scope.epoch,
    wallet: parsed.wallet,
    action: parsed.action,
    resource: parsed.resourceId,
    payload,
    nonceId,
    nonce,
    expiresAt,
  })

  return {
    nonceId,
    nonce,
    expiresAt,
    challengeText,
    origin: scope.origin,
    network: scope.networkId,
    epoch: scope.epoch,
    payload,
  }
}

type NonceRow = {
  nonce: string
  expires_at: Date | string
  origin: string | null
  network_id: string | null
  deployment_epoch: string | null
  payload_digest: string | null
}

function isTopLevelSql(sql: postgres.Sql | postgres.TransactionSql): sql is postgres.Sql {
  return typeof (sql as postgres.Sql).begin === 'function'
}

export async function consumeVerifiedNonce(
  sql: postgres.Sql | postgres.TransactionSql,
  input: {
    nonceId: string
    wallet: string
    action: AuthAction
    resourceId: string
    payloadDigest?: string
    signature: string
  },
  scope: ChallengeScope,
): Promise<boolean> {
  const parsed = consumeNonceSchema.safeParse(input)
  if (!parsed.success) return false
  const { nonceId, wallet, action, resourceId, signature } = parsed.data
  const expectedPayload = parsed.data.payloadDigest ?? EMPTY_PAYLOAD_DIGEST

  const run = async (tx: postgres.Sql | postgres.TransactionSql): Promise<boolean> => {
    const rows = await tx<NonceRow[]>`
      select nonce, expires_at, origin, network_id, deployment_epoch, payload_digest
      from action_nonces
      where id = ${nonceId}
        and wallet = ${wallet}
        and action = ${action}
        and resource_id = ${resourceId}
        and origin = ${scope.origin}
        and network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and payload_digest = ${expectedPayload}
        and consumed_at is null
        and expires_at > now()
      for update
    `
    const row = rows[0]
    if (
      !row ||
      row.origin !== scope.origin ||
      row.network_id !== scope.networkId ||
      row.deployment_epoch !== scope.epoch ||
      row.payload_digest !== expectedPayload
    ) {
      return false
    }

    const expiresDate = row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at)
    if (Number.isNaN(expiresDate.getTime()) || expiresDate.getTime() <= Date.now()) {
      return false
    }

    const challengeText = buildChallengeMessage({
      origin: row.origin,
      network: row.network_id,
      epoch: row.deployment_epoch,
      wallet,
      action,
      resource: resourceId,
      payload: row.payload_digest,
      nonceId,
      nonce: row.nonce,
      expiresAt: formatUtcSeconds(expiresDate),
    })

    if (!verifyChallengeSignature(wallet, challengeText, signature)) {
      return false
    }

    const updated = await tx<{ id: string }[]>`
      update action_nonces
      set consumed_at = now()
      where id = ${nonceId}
        and wallet = ${wallet}
        and action = ${action}
        and resource_id = ${resourceId}
        and origin = ${scope.origin}
        and network_id = ${scope.networkId}
        and deployment_epoch = ${scope.epoch}
        and payload_digest = ${expectedPayload}
        and consumed_at is null
        and expires_at > now()
      returning id
    `
    return updated.length === 1
  }

  return isTopLevelSql(sql) ? sql.begin(run) : run(sql)
}

export function mountAuthNonceRoutes(app: Hono, sql: postgres.Sql, scope: ChallengeScope, path = '/api/v2/auth/nonce'): void {
  app.post(path, async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid input' }, 400)
    }
    const parsed = nonceRequestSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid input' }, 400)
    }
    if (parsed.data.deploymentEpoch !== undefined && parsed.data.deploymentEpoch !== scope.epoch) {
      return c.json({ error: 'Deployment epoch mismatch' }, 403)
    }
    const created = await createNonce(sql, parsed.data, scope)
    return c.json(created, 200)
  })
}
