import { randomBytes, createHash } from 'node:crypto'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { Hono, type Context } from 'hono'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import type postgres from 'postgres'
import { z } from 'zod'

export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const secret = () => randomBytes(32).toString('hex')
const options = { secure: true, httpOnly: true, sameSite: 'Lax' as const, path: '/' }
const sessionName = '__Host-sp-session'
type Identity = {
  id: string
  wallet: string
  public_key: string | null
  display_name: string | null
  setup: string
}
export function authenticated(
  sql: postgres.Sql,
  origin: string,
  trustOnly = false,
) {
  const app = new Hono<{ Variables: { user: Identity } }>()
  async function session(c: Context, id: string) {
    const seconds = 12 * 3600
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
    const flowCookie = '__Host-sp-flow'
    const statement = (wallet: string, nonce: string) =>
      ['StemProof: sign in', origin, 'Stellar Testnet', wallet, nonce].join('\n')
    app.post('/login/challenge', async (c) => {
      const { wallet } = z.strictObject({ wallet: z.string().refine(StrKey.isValidEd25519PublicKey) }).parse(await c.req.json())
      const flow = secret(), nonce = secret()
      await sql`insert into wallet_logins values(${digest(flow)},${wallet},${nonce},now()+interval '5 minutes')`
      setCookie(c, flowCookie, flow, { ...options, maxAge: 300 })
      return c.json({ nonce })
    })
    app.post('/login', async (c) => {
      const { signature } = z.strictObject({ signature: z.string().regex(/^[a-f0-9]{128}$/) }).parse(await c.req.json())
      const [flow] = await sql`delete from wallet_logins where digest=${digest(getCookie(c,flowCookie) ?? '')}
        and expires>clock_timestamp() returning wallet,nonce`
      deleteCookie(c, flowCookie, options)
      if (!flow || !Keypair.fromPublicKey(flow.wallet).verifyMessage(
        Buffer.from(statement(flow.wallet,flow.nonce)), Buffer.from(signature,'hex')))
        return c.json({ error: 'Wallet signature invalid or expired. Sign in again.' },401)
      const [row] = await sql`insert into identities(wallet) values(${flow.wallet})
        on conflict(wallet) do update set wallet=excluded.wallet returning id`
      await session(c,row!.id)
      return c.json({ ok: true })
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
    >`select i.id,i.wallet,i.public_key,i.display_name,i.setup from sessions s join identities i on i.id=s.principal where s.digest=${digest(getCookie(c, sessionName) ?? '')} and i.wallet is not null and s.expires>now() and (i.expires is null or i.expires>now())`
    const expected = c.req.header('X-StemProof-Account')
    if (expected && expected !== (identity?.id ?? 'anonymous'))
      return c.json({ error: 'Account changed. Reopen Team.' }, 412)
    const response = c.req.path.match(/^\/(?:api\/v1\/)?invitations\/([^/]+)\/respond$/)
    if (!trustOnly && c.req.method === 'POST' && (response || c.req.path.endsWith('/accept'))) {
      const unavailable = () => c.json({ error: 'Invitation unavailable.' }, 410)
      if (!identity) return c.json({ error: 'Sign in to continue.' }, 401)
      if (response && !z.uuid().safeParse(response[1]).success) return unavailable()
      const body = await c.req.json()
      const token = response ? null : z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body).token
      const decline = response && z.strictObject({ decision: z.enum(['accept', 'decline']) }).parse(body).decision === 'decline'
      const result = await sql.begin(async (tx) => {
        const [invite] =
          await tx`select * from invites where ${token ? tx`digest=${digest(token)} and purpose='link'` :
            tx`id=${response![1]!} and wallet=${identity.wallet} and purpose='wallet'`}
            and expires>clock_timestamp() for update`
        if (!invite) return null
        await tx`select id from identities where id=${identity.id} for update`
        if (invite.project && !(await tx`select id from campaigns where id=${invite.project}
          and space=${invite.space} for share`).length) return null
        {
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
        {
          const existing = await tx`select project from members where space=${invite.space}
            and principal=${identity.id} and (project is null or ${invite.project}::uuid is null or project=${invite.project})`
          if (existing.length) return 'conflict'
        }
        if (decline) {
          await tx`delete from invites where id=${invite.id}`
          if (invite.project)
            await tx`insert into inbox_events values(gen_random_uuid(),${invite.space},${invite.project},
              ${invite.issuer},'declined',${invite.part},now()+interval '7 days')`
          return { declined: true }
        }
        const person = identity.id
        await tx`insert into members values(${invite.space},${person},${invite.role},${invite.project},${invite.part})`
        await tx`delete from invites where id=${invite.id}`
        await tx`insert into events(space,actor,action) values(${invite.space},${person},'Invitation accepted')`
        return { space: invite.space, project: invite.project, role: invite.role }
      })
      if (response && (!result || typeof result === 'string')) return unavailable()
      if (!result) return c.json({ error: 'Invitation expired or already used.' }, 410)
      if (result === 'conflict')
        return c.json({ error: 'Membership already exists. Ask the owner to check your role.' }, 409)
      return c.json(result)
    }
    if (!identity)
      return c.json({ error: 'Sign in to continue.', ...(trustOnly ? { code: 'sign_in' } : {}) }, 401)
    c.set('user', identity)
    return next()
  })
  if (!trustOnly)
    app.post('/invitation-preview', async (c) => {
      const { token } = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await c.req.json())
      const [invite] = await sql`select i.id,s.name as workspace,p.title as project,i.role,i.part,i.expires,
        coalesce(nullif(trim(a.display_name),''),a.wallet) as inviter from invites i join identities a on a.id=i.issuer
        join spaces s on s.id=i.space left join campaigns p on p.id=i.project
        where i.digest=${digest(token)} and i.purpose='link' and i.expires>now()`
      return c.json(invite ?? { id: null })
    })
  if (!trustOnly)
    app.get('/invitations', async (c) => {
      const user = c.get('user')
      const invitations = await sql`select i.id,s.name as workspace,p.title as project,i.role,i.part,
        coalesce(nullif(trim(a.display_name),''),m.role,'workspace administrator') as inviter,i.expires
        from invites i join spaces s on s.id=i.space
        left join campaigns p on p.space=i.space and p.id=i.project
        left join identities a on a.id=i.issuer
        left join members m on m.space=i.space and m.principal=i.issuer and m.project is null
        where i.wallet=${user.wallet} and i.expires>now() and i.purpose='wallet'
        and (m.role='owner' or (m.role='admin' and i.role<>'admin')
          or (m.role='producer' and i.project is not null and (i.role='client' or (i.role='musician' and i.part is not null))))
        and not exists(select 1 from members existing where existing.space=i.space and existing.principal=${user.id}
          and (existing.project is null or i.project is null or existing.project=i.project))
        order by i.expires,i.id`
      return c.json({ invitations })
    })
  if (!trustOnly)
    app.post('/renew', async (c) => {
      const user = c.get('user')
      const value = secret()
      const rows = await sql`update sessions set digest=${digest(value)}, expires=now()+interval '12 hours'
      where digest=${digest(getCookie(c, sessionName) ?? '')} and principal=${user.id} and expires>now() returning principal`
      if (!rows.length) return c.json({ error: 'Sign in again.' }, 401)
      setCookie(c, sessionName, value, { ...options, maxAge: 43200 })
      return c.json({ ok: true })
    })
  return app
}
