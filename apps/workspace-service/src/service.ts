import { StrKey } from '@stellar/stellar-sdk'
import { access, artifact, grant, feedback, history } from './deliveries.ts'
import { snapshot, checksum, reserve, publish } from './projects.ts'
import { randomUUID } from 'node:crypto'
import { capabilities } from './config.ts'
import { getCookie } from 'hono/cookie'
import { Conflict, enroll } from './enrollment.ts'
import type { Authority } from './trust.ts'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import type postgres from 'postgres'
import { authenticated, secret, digest } from './auth.ts'
import type { Configuration } from 'openid-client'
import { readFile } from 'node:fs/promises'

export interface Storage {
  put: (key: string, body: Uint8Array) => Promise<void>
  get: (key: string) => Promise<Uint8Array>
  remove: (key: string) => Promise<void>
}
const title = z.string().trim().min(1).max(100)
const uuid = z.uuid()
const role = z.enum(['producer', 'editor', 'musician', 'reviewer', 'admin', 'client'])
const denied = () => {
  throw new HTTPException(403, { message: 'This action is outside your workspace access.' })
}
const limit = 42 * 1024 * 1024
export async function migrate(sql: postgres.Sql) {
  await sql.unsafe(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'))
}
export async function prune(sql: postgres.Sql, storage: Storage) {
  await sql.begin(async (tx) => {
    const abandoned = await tx`select id from pending_uploads where created<now()-interval '1 hour'
      order by created limit 100 for update skip locked`
    for (const row of abandoned) {
      await storage.remove('sealed-' + row.id)
      await tx`delete from pending_uploads where id=${row.id}`
    }
  })
  await sql`delete from delivery_access where at<=now()-interval '30 days'`
  await sql`delete from notification_jobs where expires<=now()`
  await sql`delete from inbox_events where expires<=now()`
  await sql`delete from trust_challenges where expires<=now()`
  await sql`delete from trust_events where at<=now()-interval '30 days'`
  await sql`delete from sessions where expires<=now()`
  await sql`delete from logins where expires<=now()`
  await sql`delete from invites where expires<=now()`
  await sql`delete from members using identities where principal=identities.id and identities.expires<=now()`
  const rows =
    await sql`select id,object_id from parcels where not removed and (expires<=now() or (revoked and expires<now()+interval '6 days 23 hours')) limit 100`
  for (const row of rows) {
    await storage.remove(row.object_id ? 'sealed-' + row.object_id : row.id)
    await sql`update parcels set removed=true where id=${row.id}`
  }
}
export function service(
  sql: postgres.Sql,
  origin: string,
  provider: () => Promise<Configuration>,
  storage: Storage,
  mail: (email: string, text: string) => Promise<void>,
  authority?: Authority,
) {
  const root = new Hono()
  const app = authenticated(sql, origin, provider)
  root.use('*', bodyLimit({ maxSize: limit }))
  root.onError((e, c) => {
    if (c.req.path.startsWith('/api/v2/')) {
      if (e instanceof Conflict)
        return c.json({ error: e.message, code: 'conflict', currentRevision: e.currentRevision }, 409)
      if (e instanceof HTTPException)
        return c.json(
          {
            error: e.message,
            code:
              e.status === 403
                ? 'denied'
                : e.status === 410
                  ? 'expired'
                  : e.status === 503
                    ? 'unavailable'
                    : 'invalid_input',
          },
          e.status,
        )
      if (e instanceof SyntaxError || e instanceof z.ZodError)
        return c.json({ error: 'Check the submitted fields.', code: 'invalid_input' }, 400)
      return c.json({ error: 'Workspace operation unavailable.', code: 'unavailable' }, 503)
    }
    if (e instanceof HTTPException) return c.json({ error: e.message }, e.status)
    if (e instanceof SyntaxError || e instanceof z.ZodError)
      return c.json({ error: 'Check the submitted fields.' }, 400)
    return c.json({ error: 'Workspace operation unavailable. Refresh and try again.' }, 503)
  })
  root.get('/ready', async (c) => {
    await sql`select 1`
    return c.json({ ready: true })
  })
  root.get('/api/v1/capabilities', async (c) => {
    c.header('Cache-Control', 'no-store')
    await sql`select 1`
    return c.json(capabilities)
  })
  app.get('/campaigns', async (c) => {
    const user = c.get('user')
    if (!user.subject) return denied()
    const saved = await sql`select c.id as project,c.space,s.name as workspace,c.title,f.brief::jsonb->>'label' as label
      from campaign_confirmations f join campaigns c on c.id=f.project join spaces s on s.id=c.space
      where exists(select 1 from members m where m.space=c.space and m.principal=${user.id}
        and (m.project is null or m.project=c.id))
      order by f.confirmed desc`
    c.header('Cache-Control','no-store')
    return c.json(saved)
  })
  app.get('/me', async (c) => {
    const u = c.get('user')
    const spaces =
      await sql`select s.id,s.name,m.role,m.project,m.part,c.title as "projectTitle" from members m join spaces s on m.space=s.id left join campaigns c on c.id=m.project where m.principal=${u.id} order by name`
    return c.json({
      id: u.id,
      email: u.email,
      guest: !u.subject,
      notifications: u.notifications,
      spaces,
      profile: { displayName: u.display_name ?? '', setup: u.setup },
    })
  })
  app.post('/profile', async (c) => {
    const user = c.get('user')
    if (!user.subject) return denied()
    const { displayName, setup } = z
      .strictObject({
        displayName: title.regex(/^[^\p{Cc}\p{Cf}]+$/u),
        setup: z.enum(['start', 'backup', 'wallet', 'review']),
      })
      .parse(await c.req.json())
    await sql`update identities set display_name=${displayName}, setup=${setup} where id=${user.id}`
    return c.json({ ok: true })
  })
  app.post('/preferences', async (c) => {
    const value = z.boolean().parse((await c.req.json<Record<string, unknown>>()).notifications)
    await sql`update identities set notifications=${value} where id=${c.get('user').id}`
    return c.json({ ok: true })
  })
  app.get('/transfer-vault', async (c) => {
    const user = c.get('user')
    if (c.req.header('X-StemProof-Account') !== user.id) return denied()
    const [row] = await sql`select v.wallet,v.nonce,v.salt,v.encrypted,i.public_key as key
      from transfer_vaults v join identities i on i.id=v.principal where v.principal=${user.id}`
    return c.json({ vault: row ?? null })
  })
  app.post('/transfer-vault', async (c) => {
    const user = c.get('user')
    if (c.req.header('X-StemProof-Account') !== user.id) return denied()
    const v = z.strictObject({
      wallet: z.string().refine(v => StrKey.isValidEd25519PublicKey(v)),
      nonce: uuid,
      salt: z.string().regex(/^[a-f0-9]{64}$/),
      key: z.string().max(16384).regex(/^-----BEGIN PGP PUBLIC KEY BLOCK-----[\s\S]+-----END PGP PUBLIC KEY BLOCK-----\s*$/),
      encrypted: z.string().max(65536).regex(/^-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]+-----END PGP PRIVATE KEY BLOCK-----\s*$/),
    }).parse(await c.req.json())
    await sql.begin(async tx => {
      const [updated] = await tx`update identities set public_key=${v.key}
        where id=${user.id} and public_key is null returning id`
      if (!updated) throw new HTTPException(409, { message: 'Private transfers already configured. Reopen Team.' })
      await tx`insert into transfer_vaults(principal,wallet,nonce,salt,encrypted)
        values(${user.id},${v.wallet},${v.nonce},${v.salt},${v.encrypted})`
    })
    return c.json({ ok: true })
  })
  app.post('/spaces', async (c) => {
    const u = c.get('user')
    if (!u.subject) return denied()
    const { id, name } = z
      .object({ id: uuid, name: title })
      .parse(await c.req.json<Record<string, unknown>>())
    await sql.begin(async (tx) => {
      const inserted =
        await tx`insert into spaces values(${id},${name},${u.id}) on conflict do nothing returning id`
      if (inserted.length) await tx`insert into members values(${id},${u.id},'owner',null)`
    })
    return c.json({ id })
  })
  app.all('/spaces/:space/:op', async (c) => {
    const u = c.get('user'),
      space = uuid.parse(c.req.param('space')),
      op = c.req.param('op')
    const scope = uuid.optional().parse(c.req.query('scope')) ?? null
    const grants = await sql`select * from members where principal=${u.id} and space=${space}
      and (${scope}::uuid is null or project=${scope})`
    const [m] = grants
    if (!m || grants.length !== 1) return denied()
    const admin = ['owner', 'admin'].includes(m.role)
    const produce = admin || m.role === 'producer'
    const event = async (action: string) => {
      await sql`insert into events(space,actor,action) values(${space},${u.id},${action})`
    }
    if (c.req.method === 'GET' && op === 'overview') {
      const [members, projects, activity, parcels, invitations] = await Promise.all([
        sql`select i.id,i.public_key,i.email,m.role,m.project,m.part,i.setup from members m join identities i on i.id=m.principal where space=${space} and (i.expires is null or i.expires>now()) and (${!m.project} or i.id=${u.id} or (m.project is null and m.role in ('owner','admin','producer'))) order by email`,
        sql`select * from campaigns where space=${space} and (${!m.project} or id=${m.project}) order by title`,
        m.project
          ? []
          : sql`select e.action,e.at,i.email from events e join identities i on i.id=e.actor where space=${space} order by at desc limit 30`,
        sql`select p.id,p.project,p.sender,p.recipient,p.kind,p.bytes,p.expires,p.opened,p.part,p.digest,p.created,p.edition,p.parent_edition from parcels p join campaigns a on a.id=p.project where a.space=${space} and (${!m.project} or p.project=${m.project}) and (p.sender=${u.id} or p.recipient=${u.id}) and not revoked and expires>now() order by expires desc`,
        produce
          ? sql`select i.id,email,role,part,project,i.expires,case when j.sent is not null then 'sent' when j.attempts>0 then 'unsent · retry scheduled' when i.purpose='project' and i.job is null then 'link created' when j.id is null then 'sent' else 'queued' end as status from invites i left join notification_jobs j on i.job=j.id where space=${space} and i.expires>now() and (${admin} or issuer=${u.id})`
          : [],
      ])
      const notices = await sql`select e.*,p.edition from inbox_events e left join parcels p on p.id=e.parcel where e.space=${space} and e.recipient=${u.id}
        and (${!m.project} or e.project=${m.project}) and e.expires>now()`
      const deliveries = produce || m.role === 'editor' ? await history(sql, space, u.id, admin) : []
      return c.json({ members, projects, activity, parcels, invitations, notices, deliveries })
    }
    const sessionHash = digest(getCookie(c, '__Host-sp-session') ?? '')
    const verified = u.subject && c.req.header('X-StemProof-Account') === u.id
    if (c.req.method === 'POST' && op === 'feedback' && verified) {
      const { id, edition, request } = feedback.parse(await c.req.json())
      await access(sql, storage, space, u.id, sessionHash, id, edition, request)
      return c.json({ ok: true })
    }
    if (c.req.method === 'GET' && op === 'download') {
      const id = uuid.parse(c.req.query('id'))
      const [row] =
        await sql`select p.id,p.object_id,p.digest,p.kind,p.part from parcels p join campaigns a on a.id=p.project where p.id=${id} and a.space=${space} and recipient=${u.id} and (${!m.project} or p.project=${m.project}) and expires>now() and not revoked`
      if (!row || (m.part && row.part !== m.part)) return denied()
      if (artifact(row.kind)) {
        if (!verified) return denied()
        const data = await access(sql, storage, space, u.id, sessionHash, id, c.req.query('edition'))
        if (!data) return denied()
        return c.body(data, 200, {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'private, no-store',
        })
      }
      if (row.digest) {
        const permitted = ['request', 'offer', 'preview', 'payment'].includes(row.kind)
          ? m.role === 'musician'
          : ['quote', 'consent'].includes(row.kind)
            ? produce
            : row.kind === 'brief'
              ? produce || m.role === 'editor'
              : ['policy', 'validators'].includes(row.kind) || ['editor', 'reviewer', 'client'].includes(m.role)
        if (!permitted) return denied()
      }
      const data = new Uint8Array(await storage.get(row.object_id ? 'sealed-' + row.object_id : id))
      if (row.digest && checksum(data) !== row.digest)
        throw new HTTPException(503, { message: 'Transfer integrity check failed.' })
      return c.body(data, 200, {
        'Content-Type': 'application/octet-stream',
      })
    }
    if (c.req.method !== 'POST') return denied()
    if (op === 'share') {
      const {
        project,
        recipient,
        kind,
        id,
        key,
        part,
        digest: hash,
      } = z
        .object({
          project: uuid,
          recipient: uuid,
          id: uuid,
          key: z.string().length(64),
          part: z.enum(['drums', 'bass', 'keys']).optional(),
          digest: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .optional(),
          kind: z.enum([
            'payment',
            'preview',
            'request',
            'offer',
            'quote',
            'consent',
            'listening',
            'backup',
            'private',
            'brief',
            'policy',
            'validators',
          ]),
        })
        .parse(c.req.query())
      if (artifact(kind) && (!verified || !hash || part)) return denied()
      const delivery = artifact(kind) ? grant.parse(c.req.query()) : undefined
      if (delivery && delivery.parent === delivery.edition) return denied()
      if (m.project && m.project !== project) return denied()
      const [usage] =
        await sql`select count(*)::int as sent from parcels where sender=${u.id} and created>now()-interval '1 hour'`
      if (!hash && usage!.sent >= 60)
        return c.json({ error: 'Hourly transfer limit reached. Try again later.' }, 429)
      const [target] =
        await sql`select i.*,m.role,m.part from members m join identities i on i.id=m.principal join campaigns a on m.space=a.space where m.space=${space} and a.id=${project} and i.id=${recipient} and (m.project is null or m.project=a.id) and (i.expires is null or i.expires>now())`
      if (!target?.public_key || digest(target.public_key) !== key || recipient === u.id) return denied()
      const response = ['quote', 'consent'].includes(kind)
      const allowed = response
        ? m.role === 'musician' && ['owner', 'admin', 'producer'].includes(target.role)
        : kind === 'brief'
          ? m.role === 'reviewer' && ['owner', 'admin', 'producer', 'editor'].includes(target.role)
          : ['policy', 'validators'].includes(kind)
            ? admin
            : ['request', 'offer', 'preview', 'payment'].includes(kind)
              ? produce && target.role === 'musician'
              : (produce || m.role === 'editor') && ['reviewer', 'editor', 'client'].includes(target.role)
      if (
        !allowed ||
        (['payment', 'preview'].includes(kind) && (!part || !hash)) ||
        (target.part && target.part !== part) ||
        (m.part && m.part !== part)
      )
        return denied()
      const data = new Uint8Array(await c.req.arrayBuffer())
      if (
        data.length < 64 ||
        data.length > limit ||
        c.req.header('content-type') !== 'application/octet-stream'
      )
        return denied()
      if (hash && checksum(data) !== hash) return denied()
      if (hash) {
        if (!u.subject || !target.subject) return denied()
        const object = await reserve(sql)
        return sql.begin(async (tx) => {
          await tx`select id from campaigns where id=${project} for update`
          const grants =
            await tx`select principal,role,part,public_key from members join identities on identities.id=principal where space=${space}
            and principal in (${u.id},${recipient}) and (project is null or project=${project}) for share`
          if (
            !grants.some((g) => g.principal === u.id && g.role === m.role && g.part === m.part) ||
            !grants.some(
              (g) =>
                g.principal === recipient &&
                g.role === target.role &&
                g.part === target.part &&
                g.public_key === target.public_key,
            )
          )
            return denied()
          const [prior] = await tx`select * from parcels where id=${id}`
          if (prior) {
            if (
              prior.sender !== u.id ||
              prior.recipient !== recipient ||
              prior.project !== project ||
              prior.kind !== kind ||
              prior.part !== (part ?? null) ||
              prior.digest !== hash ||
              prior.edition !== (delivery?.edition ?? null) ||
              prior.parent_edition !== (delivery?.parent ?? null) ||
              prior.hours !== (delivery?.hours ?? null) ||
              prior.revoked ||
              prior.expires.getTime() <= Date.now()
            )
              return denied()
            await tx`delete from pending_uploads where id=${object}`
            return c.json({ id })
          }
          if (usage!.sent >= 60)
            return c.json({ error: 'Hourly transfer limit reached. Try again later.' }, 429)
          await tx`insert into parcels(id,project,sender,recipient,kind,bytes,expires,digest,part,object_id,edition,parent_edition,hours)
            values(${id},${project},${u.id},${recipient},${kind},${data.length},now()+make_interval(hours=>${delivery?.hours ?? 168}),${hash},${part ?? null},${object},${delivery?.edition ?? null},${delivery?.parent ?? null},${delivery?.hours ?? null})`
          await publish(tx, storage, object, data)
          if (target.notifications)
            await tx`insert into notification_jobs(id,expires) select id,expires from parcels where id=${id}`
          await tx`insert into events(space,actor,action) values(${space},${u.id},'Encrypted file shared')`
          return c.json({ id })
        })
      }
      const inserted =
        await sql`insert into parcels(id,project,sender,recipient,kind,bytes,expires,revoked) values(${id},${project},${u.id},${recipient},${kind},${data.length},now()+interval '7 days',true) on conflict do nothing returning id`
      if (!inserted.length) return c.json({ error: 'Transfer already submitted. Refresh the inbox.' }, 409)
      await storage.put(id, data)
      await sql`update parcels set revoked=false where id=${id}`
      await event('Encrypted file shared')
      if (target.notifications)
        await mail(
          target.email,
          'A new encrypted file is available in StemProof. Open ' + origin + '/?space=' + space + '&project=' + project + '#team',
        ).catch(() => console.warn('Notification delivery failed'))
      return c.json({ id })
    }
    const body = await c.req.json<Record<string, unknown>>()
    if (op === 'opened') {
      const id = uuid.parse(body.id)
      const updated = await sql`update parcels set opened=coalesce(opened,now()) where id=${id}
        and recipient=${u.id} and not revoked and expires>now() and (${!m.project} or project=${m.project})
        and project in (select id from campaigns where space=${space}) returning id`
      if (
        !updated.length &&
        !(
          await sql`update inbox_events set opened=now() where id=${id}
        and space=${space} and recipient=${u.id} and (${!m.project} or project=${m.project}) returning id`
        ).length
      )
        return denied()
      return c.json({ ok: true })
    }
    if (op === 'revoke') {
      const id = uuid.parse(body.id)
      const result =
        await sql`update parcels set revoked=true where id=${id} and (sender=${u.id} or recipient=${u.id} or (${admin} and edition is not null)) and (${!m.project} or project=${m.project}) and project in (select id from campaigns where space=${space}) returning id`
      if (!result.length) return denied()
      await event('File access revoked')
      return c.json({ ok: true })
    }
    if (op === 'project' && produce) {
      const { id, name, version } = z
        .object({ id: uuid, name: title, version: z.number().int().nonnegative() })
        .parse(body)
      const result =
        version === 0
          ? await sql`insert into campaigns(id,space,title) values(${id},${space},${name}) on conflict do nothing returning id`
          : await sql`update campaigns set title=${name},version=version+1 where id=${id} and space=${space} and version=${version} returning id`
      if (!result.length) return c.json({ error: 'Project changed. Refresh before saving again.' }, 409)
      await event(version ? 'Project updated' : 'Project created')
      return c.json({ id })
    }
    if (!admin && !(produce && ['invite', 'cancel'].includes(op))) return denied()
    if (op === 'invite') {
      const [recent] =
        await sql`select count(*)::int as sent from events where actor=${u.id} and action='Invitation sent' and at>now()-interval '1 hour'`
      if (recent!.sent >= 30)
        return c.json({ error: 'Hourly invitation limit reached. Try again later.' }, 429)
      const { email, access, project, verified, part, link, replaces } = z
        .strictObject({
          email: z.email().toLowerCase(),
          access: role,
          project: uuid.nullable(),
          verified: z.boolean().optional(),
          link: z.literal(true).optional(),
          replaces: uuid.nullable().optional(),
          part: z.enum(['drums', 'bass', 'keys']).nullish(),
        })
        .parse(body)
      if (
        (access === 'admin' && m.role !== 'owner') ||
        (access === 'client' && (!verified || !project)) ||
        (project && !['reviewer', 'musician', 'client'].includes(access))
      )
        return denied()
      if (project && !(await sql`select id from campaigns where id=${project} and space=${space}`).length)
        return denied()
      if (verified && project && access === 'musician' && !part) return denied()
      if (!admin && !(verified && project && ((access === 'musician' && part) || access === 'client'))) return denied()
      if (part && (!verified || !project || access !== 'musician')) return denied()
      if (link && (!verified || !project || !u.subject || c.req.header('X-StemProof-Account') !== u.id)) return denied()
      if (verified) {
        const code = secret()
        const job = link ? null : randomUUID()
        await sql.begin(async (tx) => {
          await tx`select id from spaces where id=${space} for update`
          if (
            !admin &&
            (
              await tx`select job from invites where space=${space} and email=${email} and issuer is distinct from ${u.id}`
            ).length
          )
            return denied()
          if (replaces !== undefined) {
            const [pending] = await tx`select id from invites where space=${space} and email=${email} and expires>now() for update`
            if ((pending?.id ?? null) !== replaces)
              throw new HTTPException(409, { message: 'The pending invitation changed. Refresh Team and review it before sending.' })
          }
          await tx`delete from invites where space=${space} and email=${email}`
          await tx`insert into invites values(${digest(code)},${space},${email},${access},${project},
            now()+interval '24 hours',${part ?? null},${project ? 'project' : 'team'},${u.id},${job})`
          if (job) await tx`insert into notification_jobs(id,expires) values(${job},now()+interval '24 hours')`
          await tx`insert into events(space,actor,action) values(${space},${u.id},'Invitation sent')`
        })
        if (link) {
          c.header('Cache-Control','no-store')
          return c.json({ok:true,fragment:'#join/'+code})
        }
        return c.json({ ok: true, mailStatus: 'queued' })
      }
      const token = secret()
      await sql.begin(async (tx) => {
        await tx`delete from invites where space=${space} and email=${email}`
        await tx`insert into invites values(${digest(token)},${space},${email},${access},${project},now()+interval '24 hours')`
      })
      try {
        await mail(
          email,
          'You have been invited to StemProof as ' +
            access +
            '. ' +
            (project ? 'This guest link is private.' : 'Sign in with this email before accepting.') +
            (project && access === 'musician'
              ? ' Set up your musician key and test payment account at ' +
                origin +
                '/#invited before reviewing a licensing request. Confirm reviewer contact details with the producer separately.'
              : '') +
            ' Open within 24 hours. ' +
            origin +
            '/#join/' +
            token,
        )
      } catch {
        await sql`delete from invites where digest=${digest(token)}`
        throw Error('Mail unavailable')
      }
      await event('Invitation sent')
    } else if (op === 'cancel') {
      await sql`delete from invites where space=${space} and email=${z.email().parse(body.email)} and (${admin} or issuer=${u.id})`
      await event('Invitation cancelled')
    } else if (op === 'role') {
      const { id, access } = z.object({ id: uuid, access: role.exclude(['client']) }).parse(body)
      if (m.role !== 'owner') return denied()
      const rows =
        await sql`update members set role=${access} where space=${space} and principal=${id} and role<>'owner' and project is null returning principal`
      if (!rows.length) return denied()
      await event('Member role changed')
    } else if (op === 'remove') {
      const id = uuid.parse(body.id)
      const project = uuid.nullish().parse(body.project) ?? null
      await sql.begin(async (tx) => {
        const removed = await tx`delete from members where principal=${id} and space=${space}
          and (${project}::uuid is null or project=${project})
          and role<>'owner' and (role<>'admin' or ${m.role === 'owner'}) returning principal`
        if (!removed.length) return denied()
        await tx`update parcels set revoked=true where (recipient=${id} or (edition is not null and sender=${id}))
          and (${project}::uuid is null or project=${project})
          and project in (select id from campaigns where space=${space})`
      })
      await event('Membership removed')
    } else return denied()
    return c.json({ ok: true })
  })
  root.route('/api/v1', app)
  const trust = authenticated(sql, origin, provider, true)
  trust.on(['GET', 'POST'], '/spaces/:space/projects/:project/revisions/:version?', async (c) => {
    const user = c.get('user')
    if (!user.subject || c.req.header('X-StemProof-Account') !== user.id) return denied()
    const post = c.req.method === 'POST'
    if (post && c.req.header('content-type') !== 'application/octet-stream') return denied()
    const result = await snapshot(
      sql,
      storage,
      user.id,
      uuid.parse(c.req.param('space')),
      uuid.parse(c.req.param('project')),
      c.req.param('version'),
      c.req.query(),
      post ? new Uint8Array(await c.req.arrayBuffer()) : undefined,
    )
    return result instanceof Uint8Array
      ? c.body(result, 200, { 'Content-Type': 'application/octet-stream' })
      : c.json(result)
  })
  trust.on(['GET', 'POST'], '/spaces/:space/projects/:project/:action/:id?', async (c) => {
    const body = c.req.method === 'POST' ? await c.req.text() : undefined
    if (body && body.length > 16384) return c.json({ code: 'too_large', error: 'Request too large.' }, 413)
    const result = await enroll(
      sql,
      {
        ...c.req.param(),
        actor: c.get('user').id,
        session: getCookie(c, '__Host-sp-session')!,
        revision: c.req.query('revision'),
        body,
      },
      authority,
    )
    return c.json(result)
  })
  root.route('/api/v2', trust)
  return root
}
