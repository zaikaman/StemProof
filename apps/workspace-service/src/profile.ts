import { createHash } from 'node:crypto'
import { z } from 'zod'
import { TESTNET_IDENTITY as deployment } from '../../../packages/stellar/src/identity.ts'
import { canonical, type Root } from '../../../packages/ui/src/managedTrust.ts'

export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const deploymentDigest = digest(canonical(deployment))
export type Profile = Root & {
  reviewer: string | null
  validators: string
  firstLedger: number
  lastLedger: number
  expires: number
}

const configuration = z.strictObject({
  issuer: z.string().trim().min(1).max(100),
  publicKey: z.string().regex(/^[a-f0-9]{64}$/),
  reviewer: z.uuid().nullable(),
  firstLedger: z.int().min(deployment.firstLedger),
  lastLedger: z.int().max(2147483647),
  deploymentDigest: z.literal(deploymentDigest),
  validatorDigest: z.string(),
  expires: z.iso.datetime(),
  endpoint: z.url({ protocol: /^https$/ }),
})

export function parseProfile(config: string, validators: string) {
  const cfg = configuration.parse(JSON.parse(config))
  const endpoint = new URL(cfg.endpoint)

  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    cfg.firstLedger > cfg.lastLedger ||
    digest(validators) !== cfg.validatorDigest
  )
    throw Error('Invalid authority configuration')
  const { validatorDigest, deploymentDigest: identity, endpoint: url, expires, ...rest } = cfg
  return { endpoint, profile: { ...rest, validators, expires: Date.parse(expires) } }
}
export function policyBytes(
  id: string,
  issuedAt: number,
  firstLedger: number,
  lastLedger: number,
  validatorFileSha256: string,
  rows: readonly { actor: string; role: string; part: string; public_key: string; payout: string | null }[],
) {
  const { networkId, ...profile } = deployment
  return canonical({
    ...profile,
    schema: 'stemproof/policy/1',
    policyId: digest(id),
    issuedAt: String(Math.floor(issuedAt / 1000)),
    firstLedger,
    lastLedger,
    validatorFileSha256,
    signers: rows.map((row) => ({
      participantId: digest(row.actor),
      role: row.role,
      publicKey: row.public_key,
      displayLabel: row.part,
      ...(row.payout ? { payout: row.payout } : {}),
    })),
  })
}

export const briefSchema = z.strictObject({
  schema: z.literal('stemproof/brief/1'),
  campaignId: z.string().regex(/^[a-f0-9]{64}$/),
  recipientId: z.string().regex(/^[a-f0-9]{64}$/),
  useCode: z.literal(1),
  useAt: z.string().regex(/^[1-9][0-9]{0,11}$/),
  label: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
})
