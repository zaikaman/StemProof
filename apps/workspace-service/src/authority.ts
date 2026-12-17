import { timingSafeEqual } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk/base'
import type postgres from 'postgres'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import {
  canonical,
  proofBytes,
  verifyPacket,
  type Packet,
  type Payload,
} from '../../../packages/ui/src/managedTrust.ts'
import { TESTNET_IDENTITY } from '../../../packages/stellar/src/identity.ts'
import { briefSchema, digest, policyBytes, type Profile } from './profile.ts'

const uuid = z.uuid()
export class Denied extends Error {}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Denied()
}

// The signer reads committed proof records through a separate read-only connection.
// A workspace token alone cannot select the roster, the network or the campaign.
async function verify(raw: Uint8Array, data: Uint8Array, signature: string, sep53 = false) {
  check(typeof signature === 'string' && /^[0-9a-f]{128}$/.test(signature))
  const key = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'Ed25519', false, ['verify'])
  const message = sep53
    ? await crypto.subtle.digest('SHA-256', Buffer.concat([Buffer.from('Stellar Signed Message:\n'), data]))
    : new Uint8Array(data)
  check(await crypto.subtle.verify('Ed25519', key, Buffer.from(signature, 'hex'), message))
}

export async function authorize(sql: postgres.Sql, authority: Profile, text: string) {
  const p: Payload = JSON.parse(text)
  const now = Date.now()
  check(
    p &&
      Array.isArray(p.revocations) &&
      p.revocations.length <= 4 &&
      Number.isSafeInteger(p.revision) &&
      p.revision > 0 &&
      typeof p.policy === 'string' &&
      p.enrollment === 'account' &&
      authority.reviewer === null &&
      p.issuer === authority.issuer &&
      p.network === 'testnet' &&
      p.version === 1 &&
      p.validators === authority.validators &&
      p.expires === authority.expires &&
      p.expires > now &&
      Number.isSafeInteger(p.asOf) &&
      p.asOf <= now + 2000 &&
      p.asOf >= now - 15000 &&
      Number.isSafeInteger(p.issuedAt) &&
      p.issuedAt <= p.asOf &&
      p.asOf < p.expires,
  )
  for (const id of [p.space, p.project, p.id]) uuid.parse(id)
  // A single statement gives all evidence one PostgreSQL snapshot. Always query the primary.
  const records = await sql`
    select c.trust_revision, f.brief, client.role as confirmer,
      t.id as existing, t.bindings, t.revision as policy_revision, t.issuer, t.first_ledger, t.last_ledger,
      (select s.packet from trust_snapshots s where s.policy=t.id order by s.revision desc limit 1) as packet,
      exists(select 1 from trust_policies old where old.project=c.id and old.last_ledger>=${authority.firstLedger}) as overlap,
      roster.*
    from campaigns c
    left join campaign_confirmations f on f.project=c.id
    left join members client on client.space=c.space and client.principal=f.actor
      and (client.project is null or client.project=c.id)
    left join trust_policies t on t.project=c.id and t.id=${p.id}
    left join lateral (
      select b.id,b.actor,b.role,b.part,b.public_key,b.payout,b.revision,b.proven,
        m.role as membership,m.part as assignment,e.statement,e.key_proof,e.payout_proof,e.sep53
      from trust_bindings b
      join members m on m.space=c.space and m.principal=b.actor and (m.project is null or m.project=c.id)
      join identities i on i.id=b.actor
      left join enrollment_proofs e on e.binding=b.id
      where b.project=c.id and (t.id is null or b.id=any(t.bindings))
        and i.subject is not null and (i.expires is null or i.expires>now())
        and not exists(select 1 from trust_revocations where binding=b.id)
      order by b.id limit 5
    ) roster on true
    where c.id=${p.project} and c.space=${p.space}
    order by roster.id`
  const [project] = records
  check(Date.now() < authority.expires && Date.now() - p.asOf <= 15000)
  check(project && p.brief === (project.brief ?? undefined))
  if (project.brief != null) {
    check(project.confirmer === 'client' && p.brief && p.brief.length <= 2048)
    check(canonical(briefSchema.parse(JSON.parse(p.brief))) === p.brief)
  }
  const rows = records.filter((r) => r.id)
  const prior = project.existing ? project : undefined
  if (prior) {
    check(prior.packet && prior.bindings.length === 4 && new Set(prior.bindings).size === 4)
    const packet: Packet = prior.packet
    await verifyPacket(packet, [authority])
    const old = packet.payload
    check(
      old.enrollment === 'account' &&
        prior.policy_revision === old.revision &&
        prior.policy_revision <= project.trust_revision &&
        prior.issuer === p.issuer &&
        prior.first_ledger === authority.firstLedger &&
        prior.last_ledger === authority.lastLedger,
    )
    check(p.asOf >= old.asOf && (!old.brief || p.brief === old.brief))
    const revocations = [...old.revocations]
    // A refresh may extend historical coverage only while all original assignments remain valid.
    // Withdrawal must still be possible even if another member has already lost access.
    if (p.revocations.length === revocations.length) {
      check(rows.length === 4 && !revocations.length)
      check(
        rows.every((r) =>
          r.role === 'musician'
            ? r.membership === 'musician' && r.assignment === r.part.toLowerCase()
            : r.role === 'editor' && ['editor', 'owner', 'admin', 'producer'].includes(r.membership),
        ),
      )
      check(
        old.policy ===
          policyBytes(
            old.id,
            old.issuedAt,
            authority.firstLedger,
            authority.lastLedger,
            digest(authority.validators),
            rows.map((r) => ({
              actor: r.actor,
              role: r.role,
              part: r.part,
              public_key: r.public_key,
              payout: r.payout,
            })),
          ),
      )
    }
    if (p.revocations.length > revocations.length) {
      const withdrawal = z
        .strictObject({
          bindingId: z.uuid(),
          effectiveAt: z.int().positive().max(p.asOf),
          reasonCode: z.enum(['withdrawn', 'compromised', 'replaced']),
        })
        .parse(p.revocations.at(-1))
      check(
        prior.bindings.includes(withdrawal.bindingId) &&
          !revocations.some((r) => r.bindingId === withdrawal.bindingId),
      )
      revocations.push(withdrawal)
    }
    check(text === canonical({ ...old, ...(p.brief && { brief: p.brief }), revocations, asOf: p.asOf }))
    return
  }
  check(p.issuedAt > 0 && p.revision === project.trust_revision + 1 && p.asOf === p.issuedAt)
  check(!project.overlap)
  check(rows.length === 4 && new Set(rows.map((r) => r.actor)).size === 4)
  const parts = new Set(['drums', 'bass', 'keys', 'editor'])
  const keys = new Set([authority.publicKey])
  for (const r of rows) {
    const s = r.statement
    check(
      s &&
        r.revision <= project.trust_revision &&
        s.subject === r.actor &&
        s.role === r.role &&
        s.part === r.part &&
        s.publicKey === r.public_key &&
        s.payout === r.payout &&
        s.project === p.project &&
        s.space === p.space &&
        s.network === 'testnet' &&
        s.epoch === TESTNET_IDENTITY.epoch &&
        s.issuer === p.issuer &&
        s.expectedRevision === r.revision - 1 &&
        Date.parse(s.expires) > r.proven.getTime() &&
        parts.delete(r.part.toLowerCase()),
    )
    check(!keys.has(r.public_key))
    keys.add(r.public_key)
    check(/^[0-9a-f]{64}$/.test(r.public_key))
    const combined = r.role === 'musician' && r.payout === StrKey.encodeEd25519PublicKey(Buffer.from(r.public_key, 'hex'))
    if (combined) check(r.sep53 && r.key_proof === r.payout_proof)
    else await verify(Buffer.from(r.public_key, 'hex'), proofBytes('key', s), r.key_proof, r.role === 'editor' && r.sep53)
    if (r.role === 'editor') {
      check(
        r.part === 'Editor' && !r.payout && ['editor', 'owner', 'producer', 'admin'].includes(r.membership),
      )
    } else {
      check(r.role === 'musician' && r.membership === 'musician' && r.assignment === r.part.toLowerCase())
      check(StrKey.isValidEd25519PublicKey(r.payout))
      const wallet = StrKey.decodeEd25519PublicKey(r.payout)
      const destination = Buffer.from(wallet).toString('hex')
      check(combined || !keys.has(destination))
      keys.add(destination)
      await verify(wallet, proofBytes('payout', s), r.payout_proof, r.sep53)
    }
  }
  const policy = policyBytes(
    p.id,
    p.issuedAt,
    authority.firstLedger,
    authority.lastLedger,
    digest(authority.validators),
    rows.map((r) => ({
      actor: r.actor,
      role: r.role,
      part: r.part,
      public_key: r.public_key,
      payout: r.payout,
    })),
  )
  check(
    text ===
      canonical({
        version: 1,
        network: 'testnet',
        space: p.space,
        project: p.project,
        id: p.id,
        revision: p.revision,
        issuer: p.issuer,
        issuedAt: p.issuedAt,
        asOf: p.asOf,
        expires: p.expires,
        validators: p.validators,
        policy,
        enrollment: 'account',
        revocations: [],
        ...(p.brief && { brief: p.brief }),
      }),
  )
}

export function signingService(sql: postgres.Sql, profile: Profile, key: CryptoKey, token: string) {
  check(token.length >= 32 && key.type === 'private' && !key.extractable && key.algorithm.name === 'Ed25519')
  const app = new Hono()
  let start = Date.now(),
    count = 0
  app.onError(() => new Response(null, { status: 503 }))
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (process.env.DYNO && c.req.header('X-Forwarded-Proto') !== 'https') return c.body(null, 403)
    await next()
  })
  app.get('/health', (c) => c.body(null, 204))
  app.use('/sign', bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.body(null, 413) }))
  app.post('/sign', async (c) => {
    const expected = Buffer.from(digest('Bearer ' + token)),
      auth = Buffer.from(digest(c.req.header('Authorization') || ''))
    if (expected.length !== auth.length || !timingSafeEqual(expected, auth)) return c.body(null, 403)
    try {
      if (Date.now() - start >= 60000) {
        start = Date.now()
        count = 0
      }
      if (++count > 30) return c.body(null, 429)
      if (
        c.req.header('Content-Encoding') ||
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(c.req.header('Content-Type') ?? '')
      )
        return c.body(null, 415)
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await c.req.arrayBuffer(),
      )
      await authorize(sql, profile, text)
      const signature = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(text))
      const hex = Buffer.from(signature).toString('hex')
      await verifyPacket({ payload: JSON.parse(text), signature: hex }, [profile])
      return c.json({ signature: hex })
    } catch (error) {
      if (error instanceof Denied || error instanceof SyntaxError || error instanceof z.ZodError)
        return c.body(null, 403)
      return c.body(null, 503)
    }
  })
  return app
}
