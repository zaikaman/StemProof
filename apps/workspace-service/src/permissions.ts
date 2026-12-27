import { bodyLimit } from 'hono/body-limit'
import { confidentialProfile } from '../../../packages/stellar/src/deployment.ts'
import { pqKeyId, pqVerify } from '../../../generated/stemproof.js'
import { confidentialRecipient } from './reviewEvidence.ts'
import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import type { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import type { Profile } from '../../../packages/stellar/src/network.ts'
import { authentic } from '../../../packages/stellar/src/negotiation.ts'
import { verifyChallengeSignature } from './authNonce.ts'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const signature = z.string().regex(/^[a-f0-9]{128}$/)
const second = z
  .string()
  .regex(/^[1-9]\d{0,11}$/)
  .refine((s) => +s <= 253402300799)
const binding = z.strictObject({ point: z.string().regex(/^04[a-f0-9]{128}$/), signature })
const ciphertext = z
  .string()
  .min(40)
  .max(49000)
  .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
const request = z.strictObject({
  stemId: z.uuid(),
  campaignId: hash,
  recipientId: hash,
  buyerKey: binding,
  artistKey: binding,
  ciphertext,
  proposal: z.strictObject({
    validUntil: second.refine((s) => +s > Date.now() / 1000),
    confidentialMode: z.boolean(),
  }),
})
export const signedOffer = z
  .strictObject({
    proposal: z.strictObject({
      ciphertext,
      digest: hash,
      countered: z.boolean(),
      confidentialMode: z.boolean(),
    }),
    signature,
    pqKeyId: hash.optional(),
    pqSig: z
      .string()
      .regex(/^[a-f0-9]{4840}$/)
      .optional(),
  })
  .refine((o) => !!o.pqKeyId === !!o.pqSig)
export function verifyPermissionPq(publicKey: Uint8Array, keyId: string, digest: string, signature: string) {
  return (
    Buffer.from(pqKeyId(publicKey)).toString('hex') === keyId &&
    pqVerify(
      publicKey,
      Buffer.from(digest, 'hex'),
      Buffer.from(signature, 'hex'),
      new TextEncoder().encode('StemProof/v4/private_grant'),
    )
  )
}

const command = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('license_inbox'),
    publish: binding.optional(),
    stemId: z.uuid().optional(),
    offset: z.int().nonnegative(),
    limit: z.int().min(1).max(50).optional(),
  }),
  z.strictObject({ kind: z.literal('license_request'), request }),
  z.strictObject({
    kind: z.literal('license_reply'),
    id: z.uuid(),
    offer: signedOffer.nullable(),
  }),
])
const envelope = z.strictObject({
  wallet: z.string().refine((s) => StrKey.isValidEd25519PublicKey(s)),
  nonceId: z.uuid(),
  signature,
  payload: z.string().max(65536),
})
export function mountPermissions(app: Hono, sql: postgres.Sql, net: Profile, scope: ChallengeScope) {
  app.get('/api/v2/permissions/key/:wallet', async (c) => {
    c.header('Cache-Control', 'no-store')
    const [key] = await sql`select public_point as point,binding as signature from negotiation_keys
      where network_id=${net.networkId} and checkout=${net.checkout} and wallet=${c.req.param('wallet')}`
    return c.json(key ?? null)
  })
  app.post('/api/v2/permissions', bodyLimit({ maxSize: 74000 }), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const body = envelope.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'Invalid negotiation' }, 400)
    const { payload, ...proof } = body.data
    const resourceId = createHash('sha256').update(payload).digest('hex')
    let raw: unknown
    try {
      raw = JSON.parse(payload)
    } catch {
      return c.json({ error: 'Invalid request' }, 400)
    }
    const parsed = command.safeParse(raw)
    if (!parsed.success) return c.json({ error: 'Invalid encrypted negotiation' }, 400)
    const data = parsed.data
    if (
      !(await consumeVerifiedNonce(
        sql,
        { ...proof, action: data.kind, resourceId, payloadDigest: resourceId },
        scope,
      ))
    )
      return c.json({ error: 'Unauthorized' }, 403)
    const account = proof.wallet
    if (data.kind === 'license_inbox') {
      if (data.publish) {
        if (!authentic(account, data.publish)) return c.json({ error: 'Invalid inbox binding' }, 400)
        await sql`insert into negotiation_keys(network_id,checkout,wallet,public_point,binding)
          values(${net.networkId},${net.checkout},${account},${data.publish.point},${data.publish.signature})
          on conflict(network_id,checkout,wallet) do update set public_point=excluded.public_point,binding=excluded.binding`
        return c.json({ published: true })
      }
      const limit = data.limit ?? 20
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from license_requests r join catalog_stems s on s.id=r.stem_id
        where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
        and r.request ? 'ciphertext' and (r.response is null or r.response ? 'ciphertext')
        and ((${data.stemId ?? null}::uuid is null and s.payee_wallet=${account})
          or (r.buyer=${account} and r.stem_id=${data.stemId ?? null}::uuid))`
      const rows = await sql`select r.request,r.id,r.buyer,
        case when r.status='pending' and (r.request->'proposal'->>'validUntil')::bigint<=extract(epoch from now())
          then 'expired' else r.status end as status,r.response,r.grant_signature as signature,
        r.pq_key_id as "pqKeyId",encode(r.pq_sig,'hex') as "pqSig"
        from license_requests r join catalog_stems s on s.id=r.stem_id
        where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
        and r.request ? 'ciphertext' and (r.response is null or r.response ? 'ciphertext')
        and ((${data.stemId ?? null}::uuid is null and s.payee_wallet=${account})
          or (r.buyer=${account} and r.stem_id=${data.stemId ?? null}::uuid))
        order by r.created_at desc,r.id limit ${limit + 1} offset ${data.offset}`
      const hasMore = rows.length > limit
      const pageRows = hasMore ? rows.slice(0, limit) : rows
      c.header('X-Total-Count', String(countRow?.total ?? pageRows.length))
      c.header('X-Has-More', hasMore ? '1' : '0')
      return c.json(pageRows.map(({ request, ...row }) => ({ ...request, ...row })))
    }
    const allowedAssets = 'allowedAssets' in net ? [...net.allowedAssets] : [net.nativeSac]
    const [stem] = await sql`select s.id,s.musician_key as musician,s.source_digest as source,
      s.payee_wallet as payee,s.min_price_stroops::text as "minPrice",s.allowed_flags as "allowedFlags",
      s.valid_from::text as "validFrom",s.valid_until::text as "validUntil",s.agreement_digest as "agreementDigest",
      s.use_code as "useCode",coalesce(s.settlement_asset,${net.nativeSac}) as asset from catalog_stems s
      where s.checkout_contract=${net.checkout} and s.network_id=${net.networkId}
      and s.slot is null and s.active and not s.seeded and s.payee_mux_id is null
      and coalesce(s.settlement_asset,${net.nativeSac}) = any(${allowedAssets}::text[]) and s.valid_until>extract(epoch from now())
      and ((s.id=${data.kind === 'license_request' ? data.request.stemId : null}::uuid and s.payee_wallet<>${account})
        or (s.payee_wallet=${account} and s.id=(select stem_id from license_requests
          where id=${data.kind === 'license_reply' ? data.id : null}::uuid)))`
    if (!stem || stem.musician !== Buffer.from(StrKey.decodeEd25519PublicKey(stem.payee)).toString('hex'))
      return c.json({ error: 'Recording unavailable' }, 403)
    if (data.kind === 'license_request') {
      if (data.request.proposal.confidentialMode && stem.asset !== net.nativeSac)
        return c.json({ error: 'Encrypted ERC-7984 settlement requires an XLM listing.' }, 400)
      const [registered] = await sql`select public_point from negotiation_keys
        where network_id=${net.networkId} and checkout=${net.checkout} and wallet=${stem.payee}`
      if (
        registered?.public_point !== data.request.artistKey.point ||
        !authentic(account, data.request.buyerKey) ||
        !authentic(stem.payee, data.request.artistKey)
      )
        return c.json({ error: 'Invalid inbox keys' }, 400)
      await sql`update license_requests set status='expired'
        where stem_id=${stem.id} and buyer=${account} and status='pending'
          and (request->'proposal'->>'validUntil')::bigint<=extract(epoch from now())`
      const [row] = await sql`insert into license_requests(stem_id,buyer,request,confidential_mode)
        values(${stem.id},${account},${JSON.stringify(data.request)}::text::jsonb,${!!data.request.proposal.confidentialMode})
        on conflict do nothing returning id`
      return row ? c.json(row, 201) : c.json({ error: 'Request pending' }, 409)
    }
    const [row] =
      await sql`select buyer,request from license_requests where id=${data.id} and request ? 'ciphertext' and status='pending'`
    if (!row) return c.json({ error: 'Already answered' }, 409)
    const offer = data.offer
    if (offer) {
      if (offer.proposal.confidentialMode && stem.asset !== net.nativeSac)
        return c.json({ error: 'Encrypted ERC-7984 settlement requires an XLM listing.' }, 400)
      try {
        const { digest } = offer.proposal
        if (!verifyChallengeSignature(account, 'StemProof: sign permission\n' + digest, offer.signature))
          return c.json({ error: 'Invalid grant' }, 400)
        if (offer.pqKeyId && offer.pqSig) {
          const [binding] = await sql`select public_key_bytes from pq_key_bindings
            where network_id=${net.networkId} and owner_address=${account} and pq_key_id=${offer.pqKeyId}`
          if (!binding || !verifyPermissionPq(binding.public_key_bytes, offer.pqKeyId, digest, offer.pqSig))
            return c.json({ error: 'Invalid PQ signature' }, 400)
        }
      } catch {
        return c.json({ error: 'Invalid grant' }, 400)
      }
    }
    const status = !offer ? 'declined' : offer.proposal.countered ? 'countered' : 'accepted'
    const [saved] = await sql`update license_requests set status=${status},answered_at=now(),
      confidential_mode=${!!offer?.proposal.confidentialMode},pq_key_id=${offer?.pqKeyId ?? null},
      pq_sig=${offer?.pqSig ? Buffer.from(offer.pqSig, 'hex') : null},
      response=${offer ? JSON.stringify(offer.proposal) : null}::text::jsonb,grant_signature=${offer?.signature ?? null}
      where id=${data.id} and status='pending'
        and (request->'proposal'->>'validUntil')::bigint>extract(epoch from now()) returning id`
    return saved ? c.json({ status }) : c.json({ error: 'Already answered' }, 409)
  })
}

const access = envelope.omit({ payload: true })
const publication = access.extend({
  recipient: envelope.shape.wallet,
  ciphertext: z.string().regex(/^[A-Za-z0-9+/]{160}$/),
  receipt: z
    .string()
    .max(31_000_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
})
export function mountViewKeys(app: Hono, sql: postgres.Sql, scope: ChallengeScope) {
  const path = '/api/v4/deliveries/:orderId/view-key'
  const { epoch, networkId, assetContract: token } = confidentialProfile
  app.post(path, bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const orderId = c.req.param('orderId')
    const auth = access.safeParse(await c.req.json().catch(() => null))
    if (
      !hash.safeParse(orderId).success ||
      !auth.success ||
      scope.networkId !== networkId ||
      !(await consumeVerifiedNonce(sql, { ...auth.data, action: 'view_key', resourceId: orderId }, scope))
    )
      return c.json({ error: 'Unauthorized' }, 403)
    const { wallet, nonceId } = auth.data
    const row = await sql.begin(async (tx) => {
      const [grant] = await tx`select view_key_ciphertext from confidential_order_metadata
        where network_id=${networkId} and deployment_epoch=${epoch} and token_contract=${token}
        and order_id=${orderId} and recipient=${wallet}`
      await tx`insert into confidential_view_access(network_id,deployment_epoch,order_id,recipient,nonce_id,allowed)
        values(${networkId},${epoch},${orderId},${wallet},${nonceId},${!!grant})`
      return grant
    })
    return row
      ? c.json({
          orderId,
          recipient: wallet,
          ciphertext: Buffer.from(row.view_key_ciphertext).toString('base64'),
        })
      : c.json({ error: 'Unauthorized' }, 403)
  })
  // Only a proven buyer can grant access. Clients wrap the 76-byte opening
  // with a recipient-specific salt, IV and GCM tag before it leaves the device.
  app.put(path, bodyLimit({ maxSize: 31_001_024 }), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const orderId = c.req.param('orderId')
    const parsed = publication.safeParse(await c.req.json().catch(() => null))
    if (!hash.safeParse(orderId).success || !parsed.success || networkId !== scope.networkId)
      return c.json({ error: 'Invalid delivery' }, 400)
    const { receipt, ciphertext, recipient, ...auth } = parsed.data
    const payloadDigest = createHash('sha256')
      .update(JSON.stringify([recipient, ciphertext, receipt]))
      .digest('hex')
    if (
      !(await consumeVerifiedNonce(
        sql,
        { ...auth, action: 'share_view_key', resourceId: orderId, payloadDigest },
        scope,
      )) ||
      !confidentialRecipient(Buffer.from(receipt, 'base64'), orderId, auth.wallet)
    )
      return c.json({ error: 'Unauthorized' }, 403)
    await sql`insert into confidential_order_metadata(network_id,deployment_epoch,order_id,buyer,recipient,token_contract,commitment_sha256,view_key_ciphertext)
      values(${networkId},${epoch},${orderId},${auth.wallet},${recipient},${token},${orderId},${Buffer.from(ciphertext, 'base64')})
      on conflict(network_id,deployment_epoch,order_id,recipient) do update set view_key_ciphertext=excluded.view_key_ciphertext
      where confidential_order_metadata.buyer=excluded.buyer`
    return c.json({ orderId, recipient }, 201)
  })
}
