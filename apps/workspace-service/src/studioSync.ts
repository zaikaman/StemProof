import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type postgres from 'postgres'
import { z } from 'zod'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import type { Storage } from './catalog.ts'

const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const key = (id: string) => 'studio/' + id + '.stpf'
const challenge = z.strictObject({ wallet: z.string(), nonceId: z.uuid(), signature: z.string() })
const commit = z.strictObject({
  revision: z.int().nonnegative(),
  envelope: z.string().min(64).max(16 * 1024 * 1024),
  objects: z.array(z.uuid()).max(4096),
})

export function studioSync(sql: postgres.Sql, storage: Storage, scope: ChallengeScope) {
  const app = new Hono<{ Variables: { owner: string; session: string } }>()
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.post('/open', bodyLimit({ maxSize: 2048 }), async c => {
    const input = challenge.parse(await c.req.json().catch(() => null))
    const { wallet } = input
    if (!await consumeVerifiedNonce(sql, { ...input, action: 'sync_workspace', resourceId: wallet }, scope))
      return c.json({ error: 'Signature required' }, 403)
    const token = randomBytes(32).toString('hex')
    await sql`insert into studio_workspaces(wallet) values (${wallet}) on conflict do nothing`
    // The owner comes from the verified challenge. Serialize first use across service replicas.
    const keyId = await sql.begin(async tx => {
      const [row] = await tx`select key_id, revision from studio_workspaces where wallet=${wallet} for update`
      if (row!.key_id) return String(row!.key_id)
      if (row!.revision !== 0) return null
      const id = randomUUID()
      await storage.put('studio-keys/' + id + '.stpf', randomBytes(32))
      await tx`update studio_workspaces set key_id=${id} where wallet=${wallet}`
      return id
    })
    if (!keyId) return c.json({ error: 'Existing encrypted workspace needs recovery' }, 409)
    const secret = await storage.get('studio-keys/' + keyId + '.stpf')
    if (secret.length !== 32) return c.body(null, 503)
    await sql`insert into studio_sessions values (${digest(token)}, ${wallet}, now() + interval '1 hour')`
    return c.json({ token, workspaceKey: Buffer.from(secret).toString('hex') })
  })
  app.use('*', async (c, next) => {
    const session = await studioIdentity(sql, c.req.header('Authorization'))
    if (!session) return c.body(null, 401)
    c.set('owner', session.wallet)
    c.set('session', session.digest)
    await next()
  })
  app.post('/close', async c => {
    await sql`delete from studio_sessions where digest=${c.get('session')}`
    return c.body(null, 204)
  })
  app.get('/revision', async c => {
    const [state] = await sql`select revision from studio_workspaces where wallet=${c.get('owner')}`
    return c.json(state!)
  })
  app.get('/state', async c => {
    const [state] = await sql`select revision, envelope from studio_workspaces where wallet=${c.get('owner')}`
    return c.json(state!)
  })
  app.post('/objects', bodyLimit({ maxSize: 4194304 }), async c => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length < 29 || bytes.length > 4194304) return c.body(null, 400)
    const wallet = c.get('owner')
    const id = randomUUID()
    const allowed = await sql.begin(async tx => {
      await tx`select wallet from studio_workspaces where wallet=${wallet} for update`
      const [inserted] = await tx<{ id: string }[]>`
        insert into studio_objects(id,wallet,bytes,discard_after)
        select ${id},${wallet},${bytes.length},now()+interval '1 day'
        from (select count(*) as n, coalesce(sum(bytes), 0) as size from studio_objects where wallet=${wallet}) u
        where u.n < 8192 and u.size + ${bytes.length} <= ${4 * 1024 ** 3}
        returning id
      `
      return Boolean(inserted)
    })
    if (!allowed) return c.body(null, 413)
    try {
      await storage.put(key(id), bytes)
    } catch (error) {
      await sql`delete from studio_objects where id=${id} and not ready`
      throw error
    }
    await sql`update studio_objects set ready=true where id=${id}`
    return c.json({ id })
  })
  app.get('/objects/:id', async c => {
    const id = z.uuid().parse(c.req.param('id'))
    const [row] = await sql`select bytes from studio_objects where id=${id} and wallet=${c.get('owner')}
      and ready and discard_after is null`
    if (!row) return c.body(null, 404)
    const data = await storage.get(key(id))
    if (data.length !== row.bytes) return c.body(null, 503)
    return c.body(data.slice(), 200, { 'Content-Type': 'application/octet-stream' })
  })
  app.post('/state', bodyLimit({ maxSize: 18 * 1024 * 1024 }), async c => {
    const { revision, envelope, objects } = commit.parse(await c.req.json().catch(() => null))
    const wallet = c.get('owner')
    const status = await sql.begin(async tx => {
      const [row] = await tx`select revision from studio_workspaces where wallet=${wallet} for update`
      if (row?.revision !== revision) return 409
      const keys = '{' + objects.join(',') + '}'
      const valid = await tx`select id from studio_objects where wallet=${wallet} and ready
        and (discard_after is null or discard_after > now()) and id=any(${keys}::uuid[]) for update`
      if (valid.length !== objects.length) return 400
      await tx`update studio_objects set discard_after=now()+interval '1 day'
        where wallet=${wallet} and discard_after is null and not (id=any(${keys}::uuid[]))`
      await tx`update studio_objects set discard_after=null where wallet=${wallet} and id=any(${keys}::uuid[])`
      await tx`update studio_workspaces set revision=revision+1, envelope=${envelope}, updated_at=now()
        where wallet=${wallet}`
      return 200
    })
    return c.body(null, status)
  })
  return app
}

export async function pruneStudio(sql: postgres.Sql, storage: Storage) {
  await sql`delete from studio_sessions where expires_at <= now()`
  const expired = await sql`select id from studio_objects where discard_after <= now() or (not ready and discard_after is null) limit 250`
  for (const { id } of expired) {
    await storage.remove(key(id))
    await sql`delete from studio_objects where id=${id} and (discard_after <= now() or (not ready and discard_after is null))`
  }
}

export function bearerDigest(header?: string): string | undefined {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(header ?? '')?.[1]
  if (token) return digest(token)
}

export async function studioIdentity(sql: postgres.Sql, header?: string) {
  const session = bearerDigest(header)
  if (!session) return
  const [row] = await sql`select wallet from studio_sessions where digest=${session} and expires_at > now()`
  if (row) return { wallet: String(row.wallet), digest: session }
}
