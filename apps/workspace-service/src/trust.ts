import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { TESTNET_IDENTITY as deployment } from '../../../packages/stellar/src/identity.ts'
import { canonical, verifyPacket, type Payload, type Root } from '../../../packages/ui/src/managedTrust.ts'
import { digest } from './auth.ts'

export const deploymentDigest = digest(canonical(deployment))
export type Authority = Root & {
  reviewer: string | null
  validators: string
  firstLedger: number
  lastLedger: number
  expires: number
  sign: (bytes: Uint8Array) => Promise<string>
}
export function loadAuthority(env = process.env): Authority | undefined {
  if (!env.WORKSPACE_AUTHORITY) return
  const cfg = z
    .strictObject({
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
    .parse(JSON.parse(env.WORKSPACE_AUTHORITY))
  const endpoint = new URL(cfg.endpoint)
  const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
  const token = env.WORKSPACE_AUTHORITY_TOKEN
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !token ||
    cfg.firstLedger > cfg.lastLedger ||
    digest(validators) !== cfg.validatorDigest
  )
    throw Error('Invalid authority configuration')
  return {
    issuer: cfg.issuer,
    publicKey: cfg.publicKey,
    reviewer: cfg.reviewer,
    validators,
    firstLedger: cfg.firstLedger,
    lastLedger: cfg.lastLedger,
    expires: Date.parse(cfg.expires),
    async sign(bytes) {
      const result = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: new Uint8Array(bytes),
      })
      if (!result.ok) throw Error('Signing unavailable')
      return ((await result.json()) as { signature: string }).signature
    },
  }
}
export async function signed(authority: Authority, payload: Payload) {
  const signature = await authority.sign(new TextEncoder().encode(canonical(payload)))
  const packet = { payload, signature }
  await verifyPacket(packet, [authority])
  if (Date.now() >= authority.expires) throw Error('Authority expired')
  return packet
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
