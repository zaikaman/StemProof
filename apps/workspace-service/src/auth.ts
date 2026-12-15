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
}
export function authenticated(
  sql: postgres.Sql,
  origin: string,
  provider: () => Promise<oidc.Configuration>,
) {
  const app = new Hono<{ Variables: { user: Identity } }>()
  const callback = origin + '/api/v1/callback'
  async function session(c: Context, id: string, guest = false) {
    const seconds = guest ? 7 * 86400 : 12 * 3600
    const value = secret()
    await sql`insert into sessions values(${digest(value)},${id},now()+make_interval(secs=>${seconds}))`
    setCookie(c, sessionName, value, { ...options, maxAge: seconds })
  }
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Content-Type-Options', 'nosniff')
    if (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
      return c.json({ error: 'Invalid origin' }, 403)
    return next()
  })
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
    await sql`insert into logins values(${digest(id)},${state},${verifier},${nonce},now()+interval '10 minutes')`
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
    return c.redirect(origin + '/#team')
  })
  app.post('/logout', async (c) => {
    await sql`delete from sessions where digest=${digest(getCookie(c, sessionName) ?? '')}`
    deleteCookie(c, sessionName, options)
    return c.json({ ok: true })
  })
  app.use('*', async (c, next) => {
    const [identity] = await sql<
      Identity[]
    >`select i.* from sessions s join identities i on i.id=s.principal where s.digest=${digest(getCookie(c, sessionName) ?? '')} and s.expires>now() and (i.expires is null or i.expires>now())`
    if (c.req.path.endsWith('/accept') && c.req.method === 'POST') {
      const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await c.req.json())
      const result = await sql.begin(async (tx) => {
        const [invite] =
          await tx`select * from invites where digest=${digest(token)} and expires>now() for update`
        if (!invite) return null
        if (!invite.project && (!identity?.subject || identity.email !== invite.email)) return 'signin'
        const person = invite.project
          ? (
              await tx`insert into identities(email,expires) values(${invite.email},now()+interval '7 days') returning id`
            )[0]!.id
          : identity!.id
        await tx`insert into members values(${invite.space},${person},${invite.role},${invite.project}) on conflict do nothing`
        await tx`delete from invites where digest=${digest(token)}`
        await tx`insert into events(space,actor,action) values(${invite.space},${person},'Invitation accepted')`
        return { person, guest: !!invite.project }
      })
      if (!result) return c.json({ error: 'Invitation expired or already used.' }, 410)
      if (result === 'signin')
        return c.json({ error: 'Sign in with the invited address, then reopen the invitation.' }, 401)
      if (result.guest) await session(c, result.person, true)
      return c.json({ ok: true })
    }
    if (!identity) return c.json({ error: 'Sign in to continue.' }, 401)
    c.set('user', identity)
    return next()
  })
  return app
}
