import { createHmac, randomUUID } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { HTTPException } from 'hono/http-exception'
import type postgres from 'postgres'
import { z } from 'zod'
import { canonical, proofBytes, verifyPacket, type Packet } from '../../../packages/ui/src/managedTrust.ts'
import { TESTNET_IDENTITY as deployment } from '../../../packages/stellar/src/identity.ts'
import { briefSchema } from './profile.ts'
import { digest, secret } from './auth.ts'
import { deploymentDigest, policyBytes, signed, type Authority } from './trust.ts'

const uuid = z.uuid(),
  hash = z.string().regex(/^[0-9a-f]{64}$/),
  signature = z.string().regex(/^[0-9a-f]{128}$/)
const parent = { operationId: uuid, expectedRevision: z.int().nonnegative() }
const challenge = z.strictObject({
  ...parent,
  purpose: z.enum(['enroll', 'renew', 'replace']),
  role: z.enum(['musician', 'editor']),
  part: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}]+$/u),
  network: z.literal('testnet'),
  publicKey: hash,
  payout: z
    .string()
    .refine((v) => StrKey.isValidEd25519PublicKey(v))
    .nullable(),
})
const binding = z.strictObject({
  ...parent,
  challengeId: uuid,
  subjectProof: hash,
  keyProof: signature,
  payoutProof: signature.nullable(),
  payoutFormat: z.literal('sep53').optional(),
})
const policy = z.strictObject({
  ...parent,
  epoch: z.literal(deployment.epoch),
  firstLedger: z.int(),
  lastLedger: z.int(),
  bindingIds: z.array(uuid).min(1).max(100),
  validatorDigest: hash,
  deploymentDigest: z.literal(deploymentDigest),
})
const revoke = z.strictObject({
  ...parent,
  bindingId: uuid,
  effectiveAt: z.iso.datetime(),
  reasonCode: z.enum(['withdrawn', 'compromised', 'replaced']),
})
const refresh = z.strictObject({ ...parent, policyId: uuid })
function deny(): never {
  throw new HTTPException(403, { message: 'Access denied.' })
}
function expired(): never {
  throw new HTTPException(410, { message: 'Request expired. Start again.' })
}
function unavailable(): never {
  throw new HTTPException(503, { message: 'Independent review unavailable.' })
}
function invalid(): never {
  throw new HTTPException(400, { message: 'Check enrollment fields.' })
}
export class Conflict extends Error {
  currentRevision: number
  constructor(revision: number) {
    super('Refresh this project before continuing.')
    this.currentRevision = revision
  }
}
type Input = {
  space: string
  project: string
  actor: string
  session: string
  action: string
  id?: string | undefined
  body?: string | undefined
  revision?: string | undefined
}
type Tx = postgres.TransactionSql
function challengeResponse(statement: Record<string, unknown>, session: string) {
  return {
    id: statement.id,
    subject: statement.subject,
    nonce: statement.nonce,
    expires: statement.expires,
    statement,
    subjectProof: createHmac('sha256', session).update(proofBytes('subject', statement)).digest('hex'),
  }
}
async function active(tx: Tx, project: string) {
  return tx<
    {
      id: string
      actor: string
      role: string
      part: string
      public_key: string
      payout: string | null
      membership: string
      expires: Date | null
      revision: number
    }[]
  >`select b.*,m.role as membership,i.expires from trust_bindings b
 left join members m on m.principal=b.actor and m.space=(select space from campaigns where id=b.project)
 and (m.project is null or m.project=b.project) and (m.part is null or m.part=lower(b.part))
 join identities i on i.id=b.actor
 where b.project=${project} and not exists(select 1 from trust_revocations r where r.binding=b.id)
 order by b.id`
}
export async function enroll(sql: postgres.Sql, input: Input, authority?: Authority) {
  const { actor, session, action, body } = input,
    space = uuid.parse(input.space),
    project = uuid.parse(input.project)
  return sql.begin(async (tx) => {
    const [member] =
      await tx`select c.trust_revision,m.role,m.part from campaigns c join members m on m.space=c.space
 join identities i on i.id=m.principal join sessions s on s.principal=i.id
 where c.space=${space} and c.id=${project} and m.principal=${actor} and (m.project is null or m.project=c.id)
 and i.subject is not null and (i.expires is null or i.expires>now()) and s.digest=${digest(session)} and s.expires>now()
 for update of c for share of m,i,s`
    if (!member) deny()
    const current = member.trust_revision as number
    const automatic = authority?.reviewer === null
    const producer = ['owner', 'admin', 'producer'].includes(member.role)
    const enrollmentRole = automatic && producer ? 'editor' : member.role
    const [confirmation] = await tx`select brief from campaign_confirmations where project=${project}`
    const reviewer = member.role === 'reviewer' && authority?.reviewer === actor
    if (body === undefined) {
      if (action === 'trust' && !input.id) {
        const history =
          await tx`select id,revision,issuer,first_ledger,last_ledger from trust_policies where project=${project} order by revision desc`
        const rows = await active(tx, project)
        const bindings = rows
          .filter((b) => reviewer || b.actor === actor)
          .map((b) => ({
            id: b.id,
            role: b.role,
            part: b.part,
            publicKey: b.public_key,
            payout: b.payout,
            actor: b.actor,
          }))
        const latest = history[0]
        const [invalidMember] = latest
          ? await tx`select b.id from trust_bindings b join trust_policies p on b.id=any(p.bindings)
    join identities i on i.id=b.actor left join members m on m.space=${space} and m.principal=b.actor
      and (m.project is null or m.project=${project})
    where p.id=${latest.id} and (m.part<>lower(b.part) or (m.role is distinct from b.role and not (${automatic} and b.role='editor' and coalesce(m.role,'') in ('owner','admin','producer'))) or m.project<>${project} or i.expires<=now()
    or exists(select 1 from trust_revocations r where r.binding=b.id)) limit 1`
          : []
        return {
          revision: current,
          history,
          bindings,
          reviewer,
          automatic,
          producer,
          assignment: member.part,
          client: member.role === 'client',
          confirmed: !!confirmation,
          ...(member.role === 'client' && confirmation && { confirmedBrief: confirmation.brief }),
          ready:
            rows.length === 4 &&
            rows.every(
              (r) =>
                r.membership === r.role ||
                (r.role === 'editor' && ['owner', 'admin', 'producer'].includes(r.membership)),
            ),
          available:
            !!authority &&
            authority.expires > Date.now() &&
            !invalidMember &&
            (!latest ||
              (latest.issuer === authority.issuer &&
                latest.first_ledger >= authority.firstLedger &&
                latest.last_ledger <= authority.lastLedger)),
          pending: rows.some((b) => !latest || b.revision > latest.revision),
        }
      }
      if (action !== 'policies' || !input.id || !input.revision) invalid()
      const [row] = await tx`select packet from trust_snapshots s join trust_policies p on p.id=s.policy
   where p.project=${project} and p.id=${uuid.parse(input.id)} and p.revision=${z.coerce.number().int().positive().parse(input.revision)}
   order by s.revision desc limit 1`
      return row?.packet ?? deny()
    }
    if (input.id) invalid()
    const raw = JSON.parse(body)
    const { operationId, expectedRevision } = z.object(parent).parse(raw)
    const activate = automatic && producer && action === 'activate'
    const withdraw = automatic && action === 'revocations'
    const snapshot =
      automatic && action === 'snapshots' && (producer || ['client', 'editor'].includes(member.role))
    if (['policies', 'revocations', 'snapshots'].includes(action) && !reviewer && !snapshot && !withdraw)
      deny()
    if (['challenges', 'bindings'].includes(action) && !['musician', 'editor'].includes(enrollmentRole))
      deny()
    const [prior] =
      await tx`select * from trust_events where project=${project} and actor=${actor} and action=${action} and operation=${operationId}`
    const conflict = (): never => {
      throw new Conflict(current)
    }
    if (prior) {
      if (prior.request_digest !== digest(body!)) conflict()
      if (Date.now() - prior.at.getTime() > 7 * 86400000) expired()
      if (action !== 'challenges') return prior.result
      const [saved] =
        await tx`select statement from trust_challenges where id=${prior.result.id} and session_digest=${digest(session)} and expires>now()`
      if (!saved || saved.statement.role !== enrollmentRole) expired()
      return challengeResponse(saved.statement, session)
    }
    if (expectedRevision !== current) conflict()
    if (!authority || authority.expires <= Date.now()) unavailable()
    const revision = action === 'challenges' ? current : current + 1
    const id = randomUUID()
    async function record(result: Record<string, string | number>) {
      await tx`insert into trust_events(project,actor,action,operation,revision,request_digest,result)
   values(${project},${actor},${action},${operationId},${revision},${digest(body!)},${tx.json(result)})`
      if (revision !== current) await tx`update campaigns set trust_revision=${revision} where id=${project}`
      return result
    }
    const rows = await active(tx, project)
    if (action === 'confirm') {
      if (!automatic || member.role !== 'client') deny()
      if (confirmation) conflict()
      const { brief } = z
        .strictObject({
          ...parent,
          brief: briefSchema,
        })
        .parse(raw)
      await tx`insert into campaign_confirmations(project,actor,brief) values(${project},${actor},${canonical(brief)})`
      return record({ id, revision })
    }
    if (action === 'challenges') {
      const { operationId: operation, ...fields } = challenge.parse(raw)
      if (
        enrollmentRole !== fields.role ||
        (member.part && member.part !== fields.part.toLowerCase()) ||
        actor === authority.reviewer
      )
        deny()
      if (automatic && rows.some((r) => r.part.toLowerCase() === fields.part.toLowerCase())) conflict()
      if (
        automatic &&
        (fields.role === 'editor'
          ? fields.part !== 'Editor'
          : !member.part || !['drums', 'bass', 'keys'].includes(member.part))
      )
        deny()
      if ((fields.role === 'musician') !== !!fields.payout) invalid()
      const destination =
        fields.payout && Buffer.from(StrKey.decodeEd25519PublicKey(fields.payout)).toString('hex')
      if (
        fields.publicKey === authority.publicKey ||
        destination === authority.publicKey
      )
        deny()
      const [previous] =
        await tx`select public_key,payout from trust_bindings where project=${project} and actor=${actor} order by revision desc limit 1`
      if (rows.some((b) => b.actor === actor) || !!previous === (fields.purpose === 'enroll')) conflict()
      if (previous) {
        const same = previous.public_key === fields.publicKey && previous.payout === fields.payout
        if (same !== (fields.purpose === 'renew')) conflict()
      }
      const statement = {
        ...fields,
        space,
        project,
        id,
        subject: actor,
        epoch: deployment.epoch,
        issuer: authority.issuer,
        nonce: secret(),
        expires: new Date(Math.min(authority.expires, Date.now() + 300000)).toISOString(),
      }
      await tx`insert into trust_challenges values(${id},${project},${actor},${tx.json(statement)},${digest(session)},${statement.expires})`
      await record({ id })
      return challengeResponse(statement, session)
    }
    if (action === 'bindings') {
      const b = binding.parse(raw)
      const [saved] =
        await tx`delete from trust_challenges where project=${project} and actor=${actor} and id=${b.challengeId}
   and session_digest=${digest(session)} and expires>now() returning statement`
      if (!saved) expired()
      const s = saved.statement
      if (s.expectedRevision !== current) conflict()
      if (
        s.issuer !== authority.issuer ||
        s.epoch !== deployment.epoch ||
        enrollmentRole !== s.role ||
        (member.part && member.part !== s.part.toLowerCase()) ||
        actor === authority.reviewer ||
        challengeResponse(s, session).subjectProof !== b.subjectProof
      )
        deny()
      const key = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(s.publicKey, 'hex')))
      const combined = s.payout === key.publicKey()
      if (combined) {
        // The signed challenge commits to both the participant key and payout.
        if (b.payoutFormat !== 'sep53' || b.keyProof !== b.payoutProof) deny()
      } else {
        const message = Buffer.from(proofBytes('key', s))
        const proof = Buffer.from(b.keyProof, 'hex')
        if (!(s.role === 'editor' && b.payoutFormat === 'sep53'
          ? key.verifyMessage(message, proof) : key.verify(message, proof))) deny()
      }
      if (s.payout) {
        const wallet = Keypair.fromPublicKey(s.payout)
        const message = Buffer.from(proofBytes('payout', s))
        const signature = Buffer.from(b.payoutProof ?? '', 'hex')
        if (
          signature.length !== 64 ||
          !(b.payoutFormat === 'sep53'
            ? wallet.verifyMessage(message, signature)
            : wallet.verify(message, signature))
        )
          deny()
      } else if (b.payoutProof !== null) deny()
      if (
        rows.some(
          (r) =>
            r.actor === actor ||
            r.public_key === s.publicKey ||
            r.payout === key.publicKey() ||
            (s.payout && StrKey.encodeEd25519PublicKey(Buffer.from(r.public_key, 'hex')) === s.payout) ||
            r.part === s.part ||
            (s.payout && r.payout === s.payout),
        )
      )
        conflict()
      await tx`insert into trust_bindings(id,project,actor,role,part,public_key,payout,revision)
   values(${id},${project},${actor},${s.role},${s.part},${s.publicKey},${s.payout},${revision})`
      if (automatic)
        await tx`insert into enrollment_proofs values(${id},${tx.json(s)},${b.keyProof},${b.payoutProof},${b.payoutFormat === 'sep53'})`
      return record({ id, revision, status: automatic ? 'verified' : 'pending' })
    }
    if (!reviewer && !activate && !withdraw && !snapshot) deny()
    const now = Date.now()
    if (action === 'policies' || activate) {
      if (activate) {
        z.strictObject(parent).parse(raw)
        if (
          rows.length !== 4 ||
          rows.filter((r) => r.role === 'editor').length !== 1 ||
          !['drums', 'bass', 'keys'].every((part) =>
            rows.some((r) => r.role === 'musician' && r.part.toLowerCase() === part),
          )
        )
          invalid()
      }
      const p = activate
        ? {
            bindingIds: rows.map((r) => r.id),
            validatorDigest: digest(authority.validators),
            firstLedger: authority.firstLedger,
            lastLedger: authority.lastLedger,
          }
        : policy.parse(raw)
      if (
        p.validatorDigest !== digest(authority.validators) ||
        p.firstLedger < authority.firstLedger ||
        p.lastLedger > authority.lastLedger ||
        p.firstLedger > p.lastLedger
      )
        invalid()
      const selected = rows.filter((r) => p.bindingIds.includes(r.id))
      if (
        selected.length !== p.bindingIds.length ||
        selected.some(
          (r) =>
            (!activate && r.actor === actor) ||
            (r.membership !== r.role &&
              !(activate && r.role === 'editor' && ['owner', 'admin', 'producer'].includes(r.membership))) ||
            (r.expires && r.expires.getTime() <= now) ||
            r.public_key === authority.publicKey,
        )
      )
        deny()
      if (
        (await tx`select id from trust_policies where project=${project} and last_ledger>=${p.firstLedger}`)
          .length
      )
        conflict()
      const packet = await issue(authority, {
        version: 1,
        network: 'testnet',
        space,
        project,
        id,
        revision,
        issuer: authority.issuer,
        issuedAt: now,
        asOf: now,
        expires: authority.expires,
        validators: authority.validators,
        revocations: [],
        ...(automatic && { enrollment: 'account' as const }),
        ...(automatic && confirmation && { brief: confirmation.brief }),
        policy: policyBytes(id, now, p.firstLedger, p.lastLedger, p.validatorDigest, selected),
      })
      await tx`insert into trust_policies values(${id},${project},${revision},${authority.issuer},${actor},${p.bindingIds},${p.firstLedger},${p.lastLedger})`
      await tx`insert into trust_snapshots values(${id},${revision},${tx.json(packet)})`
      return record({ id, revision, issuer: authority.issuer, issuedAt: now, signature: packet.signature })
    }
    if (action !== 'revocations' && action !== 'snapshots') invalid()
    const r = action === 'revocations' ? revoke.parse(raw) : null
    if (r && withdraw && r.reasonCode === 'withdrawn') r.effectiveAt = new Date(now).toISOString()
    const target = r ? null : refresh.parse(raw).policyId
    if (r) {
      if (
        !rows.some((row) => row.id === r.bindingId && (withdraw ? row.actor === actor : row.actor !== actor))
      )
        deny()
      if (Date.parse(r.effectiveAt) > now) invalid()
      await tx`insert into trust_revocations values(${id},${r.bindingId},${actor},${authority.issuer},${r.effectiveAt},${r.reasonCode})`
    }
    const versions = await tx`select p.id,s.packet from trust_policies p cross join lateral
 (select packet from trust_snapshots where policy=p.id order by revision desc limit 1) s
 where p.project=${project} and (p.id=${target} or ${r?.bindingId ?? null}=any(p.bindings))`
    if (!r && !versions.length) deny()
    if (snapshot && (rows.length !== 4 || rows.some(row =>
      (row.expires && row.expires.getTime() <= now) ||
      (row.membership !== row.role && !(row.role === 'editor' && ['owner','admin','producer'].includes(row.membership)))
    ))) deny()
    const hashes: string[] = []
    for (const version of versions) {
      const previous = version.packet as Packet
      const old = previous.payload
      if (
        old.issuer !== authority.issuer ||
        old.id !== version.id ||
        old.project !== project ||
        old.space !== space
      )
        deny()
      await verifyPacket(previous, [authority])
      const revocations = [...old.revocations]
      if (r)
        revocations.push({
          bindingId: r.bindingId,
          effectiveAt: Date.parse(r.effectiveAt),
          reasonCode: r.reasonCode,
        })
      const packet = await issue(authority, {
        ...old,
        ...(automatic && confirmation && { brief: confirmation.brief }),
        asOf: now,
        revocations,
      })
      await tx`insert into trust_snapshots values(${version.id},${revision},${tx.json(packet)})`
      hashes.push(digest(canonical(packet)))
    }
    return record({ id, revision, snapshotDigest: digest(canonical(hashes)) })
  })
}


async function issue(...args: Parameters<typeof signed>) {
  try {
    return await signed(...args)
  } catch {
    throw new HTTPException(503, { message: 'Independent signing failed. Check authority access and retry.' })
  }
}
