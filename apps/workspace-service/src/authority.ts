import { timingSafeEqual } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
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
import { digest } from './auth.ts'
import { policyBytes, type Authority } from './trust.ts'

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unapproved request')
}

// The signer reads committed proof records through a separate read-only connection.
// A workspace token alone cannot select the roster, the network or the campaign.
export async function authorize(sql: postgres.Sql, authority: Authority, text: string) {
  const p: Payload = JSON.parse(text)
  const now = Date.now()
  check(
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
  for (const id of [p.space, p.project, p.id]) z.uuid().parse(id)
  const [project] = await sql`select c.trust_revision, f.brief from campaigns c
    left join campaign_confirmations f on f.project=c.id
    where c.id=${p.project} and c.space=${p.space}`
  check(project && p.brief === (project.brief ?? undefined))
  const [prior] =
    await sql`select s.packet,t.bindings from trust_snapshots s join trust_policies t on t.id=s.policy
    where t.project=${p.project} and t.id=${p.id} order by s.revision desc limit 1`
  if (prior) {
    const packet: Packet = prior.packet
    await verifyPacket(packet, [authority])
    const old = packet.payload
    check(p.asOf >= old.asOf && (!old.brief || p.brief === old.brief))
    const revocations = [...old.revocations]
    // A refresh may extend historical coverage only while all original assignments remain valid.
    // Withdrawal must still be possible even if another member has already lost access.
    if (p.revocations.length === revocations.length) {
      const active = await sql`select b.id from trust_bindings b
        join identities i on i.id=b.actor join members m on m.principal=b.actor and m.space=${p.space}
        where b.project=${p.project} and b.id=any(${prior.bindings}::uuid[])
        and i.subject is not null and (i.expires is null or i.expires>now())
        and (m.project is null or m.project=b.project)
        and ((b.role='musician' and m.role='musician' and m.part=lower(b.part))
          or (b.role='editor' and m.role in ('editor','owner','admin','producer')))
        and not exists(select 1 from trust_revocations where binding=b.id)`
      check(active.length === 4 && !revocations.length)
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
  check(p.revision === project.trust_revision + 1 && p.asOf === p.issuedAt)
  const overlap =
    await sql`select id from trust_policies where project=${p.project} and last_ledger>=${authority.firstLedger}`
  check(!overlap.length)
  const rows =
    await sql`select b.*,m.role as membership,m.part as assignment,e.statement,e.key_proof,e.payout_proof,e.sep53
    from trust_bindings b join members m on m.space=${p.space} and m.principal=b.actor and (m.project is null or m.project=b.project)
    join enrollment_proofs e on e.binding=b.id join identities i on i.id=b.actor
    where b.project=${p.project} and i.subject is not null and (i.expires is null or i.expires>now())
    and not exists(select 1 from trust_revocations where binding=b.id) order by b.id`
  check(rows.length === 4 && new Set(rows.map((r) => r.actor)).size === 4)
  const parts = new Set(['drums', 'bass', 'keys', 'editor'])
  const keys = new Set([authority.publicKey])
  for (const r of rows) {
    const s = r.statement
    check(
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
    keys.add(r.public_key)
    const key = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(r.public_key, 'hex')))
    check(key.verify(Buffer.from(proofBytes('key', s)), Buffer.from(r.key_proof, 'hex')))
    if (r.role === 'editor') {
      check(
        r.part === 'Editor' && !r.payout && ['editor', 'owner', 'producer', 'admin'].includes(r.membership),
      )
    } else {
      check(r.role === 'musician' && r.membership === 'musician' && r.assignment === r.part.toLowerCase())
      const wallet = Keypair.fromPublicKey(r.payout)
      keys.add(Buffer.from(wallet.rawPublicKey()).toString('hex'))
      const bytes = Buffer.from(proofBytes('payout', s)),
        sig = Buffer.from(r.payout_proof, 'hex')
      check(r.sep53 ? wallet.verifyMessage(bytes, sig) : wallet.verify(bytes, sig))
    }
  }
  check(keys.size === 8)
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

export function signingService(sql: postgres.Sql, profile: Authority, key: CryptoKey, token: string) {
  check(token.length >= 32 && key.type === 'private' && !key.extractable && key.algorithm.name === 'Ed25519')
  const app = new Hono()
  app.use('*', bodyLimit({ maxSize: 512 * 1024 }))
  app.post('/sign', async (c) => {
    const expected = Buffer.from('Bearer ' + token),
      auth = Buffer.from(c.req.header('Authorization') || '')
    if (expected.length !== auth.length || !timingSafeEqual(expected, auth)) return c.body(null, 403)
    try {
      const text = await c.req.text()
      await authorize(sql, profile, text)
      const signature = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(text))
      c.header('Cache-Control', 'no-store')
      return c.json({ signature: Buffer.from(signature).toString('hex') })
    } catch {
      return c.body(null, 403)
    }
  })
  return app
}
