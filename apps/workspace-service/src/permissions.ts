import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import type { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import type { Profile } from '../../../packages/stellar/src/network.ts'
import { privateLicense, type PermissionRequest } from '../../../packages/stellar/src/permission.ts'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const signature = z.string().regex(/^[a-f0-9]{128}$/)
const second = z
  .string()
  .regex(/^[1-9]\d{0,11}$/)
  .refine((s) => +s <= 253402300799)
const proposal = z
  .strictObject({
    price: z
      .string()
      .regex(/^[1-9]\d{0,18}$/)
      .refine((s) => BigInt(s) <= 9223372036854775807n),
    flags: z
      .int()
      .min(3)
      .max(1023)
      .refine((f) => (f & 131) === 3),
    validFrom: second,
    validUntil: second,
    agreement: z
      .string()
      .max(16384)
      .refine((s) => !!s.trim()),
  })
  .refine((p) => +p.validUntil > Math.max(+p.validFrom, Date.now() / 1000))
const request = z.strictObject({
  stemId: z.uuid(),
  campaignId: hash,
  recipientId: hash,
  salt: hash,
  commitment: hash,
  label: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  proposal,
})
const command = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('license_inbox'),
    stemId: z.uuid().optional(),
    offset: z.int().nonnegative(),
    limit: z.int().min(1).max(50).optional(),
  }),
  z.strictObject({ kind: z.literal('license_request'), request }),
  z.strictObject({
    kind: z.literal('license_reply'),
    id: z.uuid(),
    offer: z.strictObject({ proposal, signature }).nullable(),
  }),
])
const envelope = z.strictObject({
  wallet: z.string().refine((s) => StrKey.isValidEd25519PublicKey(s)),
  nonceId: z.uuid(),
  signature,
  payload: z.string().max(65536),
})
export function mountPermissions(app: Hono, sql: postgres.Sql, net: Profile, scope: ChallengeScope) {
  app.post('/api/v2/permissions', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const { payload, ...proof } = envelope.parse(await c.req.json().catch(() => null))
    const resourceId = createHash('sha256').update(payload).digest('hex')
    let raw: unknown
    try {
      raw = JSON.parse(payload)
    } catch {
      return c.json({ error: 'Invalid request' }, 400)
    }
    const data = command.parse(raw)
    if (!(await consumeVerifiedNonce(sql, { ...proof, action: data.kind, resourceId, payloadDigest: resourceId }, scope)))
      return c.json({ error: 'Unauthorized' }, 403)
    const account = proof.wallet
    if (data.kind === 'license_inbox') {
      const limit = data.limit ?? 20
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from license_requests r join catalog_stems s on s.id=r.stem_id
        where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
        and ((${data.stemId ?? null}::uuid is null and s.payee_wallet=${account})
          or (r.buyer=${account} and r.stem_id=${data.stemId ?? null}::uuid))`
      const rows = await sql`select r.request,r.id,r.buyer,
        case when r.status='pending' and (r.request->'proposal'->>'validUntil')::bigint<=extract(epoch from now())
          then 'expired' else r.status end as status,r.response,r.grant_signature as signature
        from license_requests r join catalog_stems s on s.id=r.stem_id
        where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
        and ((${data.stemId ?? null}::uuid is null and s.payee_wallet=${account})
          or (r.buyer=${account} and r.stem_id=${data.stemId ?? null}::uuid))
        order by r.created_at desc,r.id limit ${limit + 1} offset ${data.offset}`
      const hasMore = rows.length > limit
      const pageRows = hasMore ? rows.slice(0, limit) : rows
      c.header('X-Total-Count', String(countRow?.total ?? pageRows.length))
      c.header('X-Has-More', hasMore ? '1' : '0')
      return c.json(pageRows.map(({ request, ...row }) => ({ ...request, ...row })))
    }
    const [stem] = await sql`select s.id,s.musician_key as musician,s.source_digest as source,
      s.payee_wallet as payee,s.min_price_stroops::text as "minPrice",s.allowed_flags as "allowedFlags",
      s.valid_from::text as "validFrom",s.valid_until::text as "validUntil",s.agreement_digest as "agreementDigest",
      s.use_code as "useCode" from catalog_stems s
      where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
      and s.slot is null and s.active and not s.seeded and s.valid_until>extract(epoch from now())
      and ((s.id=${data.kind === 'license_request' ? data.request.stemId : null}::uuid and s.payee_wallet<>${account})
        or (s.payee_wallet=${account} and s.id=(select stem_id from license_requests
          where id=${data.kind === 'license_reply' ? data.id : null}::uuid)))`
    if (!stem || stem.musician !== Buffer.from(StrKey.decodeEd25519PublicKey(stem.payee)).toString('hex'))
      return c.json({ error: 'Recording unavailable' }, 403)
    const base = {
      ...stem,
      networkId: net.networkId,
      checkout: net.checkout,
      nativeSac: net.nativeSac,
    } as Parameters<typeof privateLicense>[0]
    if (data.kind === 'license_request') {
      try {
        privateLicense(base, data.request, account, data.request.proposal)
      } catch {
        return c.json({ error: 'Invalid proposal' }, 400)
      }
      await sql`update license_requests set status='expired'
        where stem_id=${stem.id} and buyer=${account} and status='pending'
          and (request->'proposal'->>'validUntil')::bigint<=extract(epoch from now())`
      const [row] = await sql`insert into license_requests(stem_id,buyer,request)
        values(${stem.id},${account},${JSON.stringify(data.request)}::text::jsonb)
        on conflict do nothing returning id`
      return row ? c.json(row, 201) : c.json({ error: 'Request pending' }, 409)
    }
    const [row] =
      await sql`select buyer,request from license_requests where id=${data.id} and status='pending'`
    if (!row) return c.json({ error: 'Already answered' }, 409)
    const original: PermissionRequest = row.request
    const offer = data.offer
    if (offer) {
      try {
        privateLicense(base, original, row.buyer, offer.proposal, offer.signature)
      } catch {
        return c.json({ error: 'Invalid grant' }, 400)
      }
    }
    const status = !offer
      ? 'declined'
      : Object.entries(offer.proposal).every(
            ([k, v]) => original.proposal[k as keyof typeof original.proposal] === v,
          )
        ? 'accepted'
        : 'countered'
    const [saved] = await sql`update license_requests set status=${status},answered_at=now(),
      response=${offer ? JSON.stringify(offer.proposal) : null}::text::jsonb,grant_signature=${offer?.signature ?? null}
      where id=${data.id} and status='pending'
        and (request->'proposal'->>'validUntil')::bigint>extract(epoch from now()) returning id`
    return saved ? c.json({ status }) : c.json({ error: 'Already answered' }, 409)
  })
}
