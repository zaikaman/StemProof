import { randomBytes, randomUUID } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import type { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'

export const AUTH_ACTIONS = [
  'license_request', 'license_inbox', 'license_reply',
  'list_reports','review_reports','close_report',
  'report_recording',
  'unlist_stem',
  'update_profile',
  'download_original',
  'create_review',
  'list_reviews',
  'sync_workspace',
  'revoke_review',
] as const

export type AuthAction = (typeof AUTH_ACTIONS)[number]

const NONCE_TTL_MS = 5 * 60 * 1000

const walletSchema = z.string().refine((value) => StrKey.isValidEd25519PublicKey(value))
const actionSchema = z.enum(AUTH_ACTIONS)
const resourceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^\P{Cc}+$/u)
const hexSignatureSchema = z.string().regex(/^[a-f0-9]{128}$/)
const uuidSchema = z.uuid()

const nonceRequestSchema = z.strictObject({
  wallet: walletSchema,
  action: actionSchema,
  resourceId: resourceIdSchema,
})

const consumeNonceSchema = z.strictObject({
  nonceId: uuidSchema,
  wallet: walletSchema,
  action: actionSchema,
  resourceId: resourceIdSchema,
  signature: hexSignatureSchema,
})

export function buildChallengeMessage(
  action: AuthAction,
  wallet: string,
  resourceId: string,
  nonce: string,
): string {
  return `StemProof: authorize ${action}\n${wallet}\n${resourceId}\n${nonce}`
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
  message: string
  expiresAt: string
}

export async function createNonce(sql: postgres.Sql, input: unknown): Promise<CreatedNonce> {
  const { wallet, action, resourceId } = nonceRequestSchema.parse(input)
  const nonceId = randomUUID()
  const nonce = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS)
  await sql`
    insert into action_nonces(id, wallet, action, resource_id, nonce, expires_at)
    values(${nonceId}, ${wallet}, ${action}, ${resourceId}, ${nonce}, ${expiresAt.toISOString()})
  `
  return {
    nonceId,
    nonce,
    message: buildChallengeMessage(action, wallet, resourceId, nonce),
    expiresAt: expiresAt.toISOString(),
  }
}

export async function consumeVerifiedNonce(
  sql: postgres.Sql | postgres.TransactionSql,
  input: {
    nonceId: string
    wallet: string
    action: AuthAction
    resourceId: string
    signature: string
  },
): Promise<boolean> {
  const parsed = consumeNonceSchema.safeParse(input)
  if (!parsed.success) return false
  const { nonceId, wallet, action, resourceId, signature } = parsed.data

  const rows = await sql<{ nonce: string }[]>`
    select nonce
    from action_nonces
    where id = ${nonceId}
      and wallet = ${wallet}
      and action = ${action}
      and resource_id = ${resourceId}
      and consumed_at is null
      and expires_at > now()
  `
  const row = rows[0]
  if (!row) return false

  const message = buildChallengeMessage(action, wallet, resourceId, row.nonce)
  if (!verifyChallengeSignature(wallet, message, signature)) {
    return false
  }

  const updated = await sql<{ id: string }[]>`
    update action_nonces
    set consumed_at = now()
    where id = ${nonceId}
      and wallet = ${wallet}
      and action = ${action}
      and resource_id = ${resourceId}
      and consumed_at is null
      and expires_at > now()
    returning id
  `
  return updated.length === 1
}

export function mountAuthNonceRoutes(app: Hono, sql: postgres.Sql): void {
  app.post('/api/v2/auth/nonce', async (c) => {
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
    const created = await createNonce(sql, parsed.data)
    return c.json(created, 200)
  })
}
