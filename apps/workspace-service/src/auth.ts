import { randomBytes, createHash } from 'node:crypto'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { Hono, type Context } from 'hono'
import * as oidc from 'openid-client'
import type postgres from 'postgres'
import { z } from 'zod'

export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const secret = () => randomBytes(32).toString('hex')
const options = { secure: true, httpOnly: true, sameSite: 'Lax' as const, path: '/' }
const sessionName = '__Host-sp-session'
type Identity = {
  id: string
  email: string
  subject: string | null
  notifications: boolean
  public_key: string | null
  display_name: string | null
  setup: string
}
export function authenticated(
  sql: postgres.Sql,
  origin: string,
  provider: () => Promise<oidc.Configuration>,
  trustOnly = false,
) {
  const app = new Hono<{ Variables: { user: Identity } }>()
  const callback = origin + '/api/v1/callback'
  async function session(c: Context, id: string, guest = false) {
    const seconds = guest ? 7 * 86400 : 12 * 3600
    const value = secret()
    await sql.begin(async (tx) => {
      await tx`delete from sessions where digest=${digest(getCookie(c, sessionName) ?? '')}`
      await tx`insert into sessions values(${digest(value)},${id},now()+make_interval(secs=>${seconds}))`
    })
    setCookie(c, sessionName, value, { ...options, maxAge: seconds })
  }
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Content-Type-Options', 'nosniff')
    if (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
      return c.json({ error: 'Invalid origin', ...(trustOnly ? { code: 'denied' } : {}) }, 403)
    return next()
  })
  if (!trustOnly) {
    app.get('/login', async (c) => {
      const id = secret(),
        state = oidc.randomState(),
        verifier = oidc.randomPKCECodeVerifier(),
        nonce = oidc.randomNonce()
      const url = oidc.buildAuthorizationUrl(await provider(), {
        redirect_uri: callback,
        scope: 'openid email',
        response_type: 'code',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
      })
      await sql`insert into logins values(${digest(id)},${state},${verifier},${nonce},now()+interval '10 minutes',${c.req.query('resume') === 'join'})`
      setCookie(c, '__Host-sp-flow', id, { ...options, maxAge: 600 })
      return c.redirect(url.href)
    })
    app.get('/callback', async (c) => {
      const [flow] =
        await sql`delete from logins where digest=${digest(getCookie(c, '__Host-sp-flow') ?? '')} and expires>now() returning *`
      if (!flow) return c.text('Login expired. Return to Team to sign in.', 401)
      deleteCookie(c, '__Host-sp-flow', options)
      const url = new URL(callback)
      url.search = new URL(c.req.url).search
      const grant = await oidc.authorizationCodeGrant(await provider(), url, {
        expectedNonce: flow.nonce,
        expectedState: flow.state,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      })
      const claims = grant.claims()
      if (!claims || claims.email_verified !== true || !z.email().safeParse(claims.email).success)
        return c.text('Verify your email address before joining.', 403)
      const [row] =
        await sql`insert into identities(subject,email) values(${JSON.stringify([claims.iss, claims.sub])},${String(claims.email).toLowerCase()}) on conflict(subject) do update set email=excluded.email returning id`
      await session(c, row!.id)
      return c.redirect(origin + (flow.resume_join ? '/?resume=join#team' : '/#team'))
    })
    app.post('/logout', async (c) => {
      await sql`delete from sessions where digest=${digest(getCookie(c, sessionName) ?? '')}`
      deleteCookie(c, sessionName, options)
      return c.json({ ok: true })
    })
  }
  app.use('*', async (c, next) => {
    const [identity] = await sql<
      Identity[]
    >`select i.* from sessions s join identities i on i.id=s.principal where s.digest=${digest(getCookie(c, sessionName) ?? '')} and s.expires>now() and (i.expires is null or i.expires>now())`
    const expected = c.req.header('X-StemProof-Account')
    if (expected && expected !== (identity?.id ?? 'anonymous'))
      return c.json({ error: 'Account changed. Reopen Team.' }, 412)
    const response = c.req.path.match(/^\/(?:api\/v1\/)?invitations\/([^/]+)\/respond$/)
    if (!trustOnly && c.req.method === 'POST' && (response || c.req.path.endsWith('/accept'))) {
      const unavailable = () => c.json({ error: 'Invitation unavailable.' }, 410)
      if (response && !identity?.subject) return c.json({ error: 'Sign in to continue.' }, 401)
      if (response && !z.uuid().safeParse(response[1]).success) return unavailable()
      const { token, decline } = response
        ? { token: null, decline: z.strictObject({ decision: z.enum(['accept', 'decline']) })
            .parse(await c.req.json()).decision === 'decline' }
        : z
        .strictObject({ decline: z.boolean().optional(), token: z.string().regex(/^[a-f0-9]{64}$/) })
        .parse(await c.req.json())
      const result = await sql.begin(async (tx) => {
        const [invite] =
          await tx`select * from invites where ${token ? tx`digest=${digest(token)}` :
            tx`id=${response![1]!} and email=${identity!.email} and (purpose<>'legacy' or project is null)`}
            and expires>clock_timestamp() for update`
        if (!invite) return null
        if (
          (invite.purpose !== 'legacy' || !invite.project || identity?.subject) &&
          (!identity?.subject || identity.email !== invite.email)
        )
          return 'signin'
        if (identity?.subject && !(await tx`select id from identities where id=${identity.id}
          and subject=${identity.subject} and email=${invite.email} for update`).length) return null
        if (invite.project && !(await tx`select id from campaigns where id=${invite.project}
          and space=${invite.space} for share`).length) return null
        if (invite.issuer) {
          const [sender] = await tx`select role from members where space=${invite.space}
            and principal=${invite.issuer} and project is null for share`
          if (
            !sender ||
            !(
              sender.role === 'owner' ||
              (sender.role === 'admin' && invite.role !== 'admin') ||
              (sender.role === 'producer' && invite.project && ((invite.part && invite.role === 'musician') || invite.role === 'client'))
            )
          )
            return null
        }
        if (!(await tx`select id from invites where id=${invite.id} and expires>clock_timestamp()`).length) return null
        if (identity?.subject) {
          const existing = await tx`select project from members where space=${invite.space}
            and principal=${identity.id} and (project is null or ${invite.project}::uuid is null or project=${invite.project})`
          if (existing.length) return 'conflict'
        }
        if (decline) {
          if (!identity?.subject || identity.email !== invite.email) return 'signin'
          await tx`delete from invites where id=${invite.id}`
          if (invite.project && invite.issuer)
            await tx`insert into inbox_events values(gen_random_uuid(),${invite.space},${invite.project},
              ${invite.issuer},'declined',${invite.part},now()+interval '7 days')`
          return { person: identity.id, guest: false }
        }
        const guest = !!invite.project && !identity?.subject
        const person = guest
          ? (
              await tx`insert into identities(email,expires) values(${invite.email},now()+interval '7 days') returning id`
            )[0]!.id
          : identity!.id
        await tx`insert into members values(${invite.space},${person},${invite.role},${invite.project},${invite.part})`
        await tx`delete from invites where id=${invite.id}`
        await tx`insert into events(space,actor,action) values(${invite.space},${person},'Invitation accepted')`
        return { person, guest, space: invite.space, project: invite.project, role: invite.role }
      })
      if (response) {
        if (!result || typeof result === 'string') return unavailable()
        return c.json('space' in result
          ? { space: result.space, project: result.project, role: result.role }
          : { declined: true })
      }
      if (!result) return c.json({ error: 'Invitation expired or already used.' }, 410)
      if (result === 'conflict')
        return c.json({ error: 'Membership already exists. Ask the owner to check your role.' }, 409)
      if (result === 'signin')
        return c.json({ error: 'Sign in with the invited address, then reopen the invitation.' }, 401)
      if (result.guest) await session(c, result.person, true)
      return c.json({ guest: result.guest, ...('space' in result && !result.guest
        ? { space: result.space, project: result.project, role: result.role } : {}) })
    }
    if (!identity)
      return c.json({ error: 'Sign in to continue.', ...(trustOnly ? { code: 'sign_in' } : {}) }, 401)
    c.set('user', identity)
    return next()
  })
  if (!trustOnly)
    app.post('/invitation-preview', async (c) => {
      const user = c.get('user')
      if (!user.subject) return c.json({ error: 'Verified account required.' }, 403)
      const { token } = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await c.req.json())
      const [invite] = await sql`select id from invites where digest=${digest(token)}
        and email=${user.email} and expires>now()`
      return c.json({ id: invite?.id ?? null })
    })
  if (!trustOnly)
    app.get('/invitations', async (c) => {
      const user = c.get('user')
      if (!user.subject) return c.json({ error: 'Verified account required.' }, 403)
      const invitations = await sql`select i.id,s.name as workspace,p.title as project,i.role,i.part,
        coalesce(nullif(trim(a.display_name),''),m.role,'workspace administrator') as inviter,i.expires
        from invites i join spaces s on s.id=i.space
        left join campaigns p on p.space=i.space and p.id=i.project
        left join identities a on a.id=i.issuer
        left join members m on m.space=i.space and m.principal=i.issuer and m.project is null
        where i.email=${user.email} and i.expires>now() and (i.purpose<>'legacy' or i.project is null)
        and (i.issuer is null or m.role='owner' or (m.role='admin' and i.role<>'admin')
          or (m.role='producer' and i.project is not null and (i.role='client' or (i.role='musician' and i.part is not null))))
        and not exists(select 1 from members existing where existing.space=i.space and existing.principal=${user.id}
          and (existing.project is null or i.project is null or existing.project=i.project))
        order by i.expires,i.id`
      return c.json({ invitations })
    })
  if (!trustOnly)
    app.post('/renew', async (c) => {
      const user = c.get('user')
      if (!user.subject) return c.json({ error: 'Guests need a fresh invitation.' }, 403)
      const value = secret()
      const rows = await sql`update sessions set digest=${digest(value)}, expires=now()+interval '12 hours'
      where digest=${digest(getCookie(c, sessionName) ?? '')} and principal=${user.id} and expires>now() returning principal`
      if (!rows.length) return c.json({ error: 'Sign in again.' }, 401)
      setCookie(c, sessionName, value, { ...options, maxAge: 43200 })
      return c.json({ ok: true })
    })
  return app
}
