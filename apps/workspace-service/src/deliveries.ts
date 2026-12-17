import type postgres from 'postgres'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { checksum } from './projects.ts'
import type { Storage } from './service.ts'

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
export const grant = z.object({
  edition: fingerprint,
  parent: fingerprint.optional(),
  hours: z.coerce.number().int().min(1).max(168),
})
export const feedback = z.strictObject({
  id: z.uuid(),
  edition: fingerprint,
  request: z.enum(['shorter', 'evidence', 'campaign', 'mix']),
})
export const artifact = (kind: string) => ['private', 'listening', 'backup'].includes(kind)

export async function history(sql: postgres.Sql, space: string, actor: string, admin: boolean) {
  return sql`select p.id,p.project,p.kind,p.recipient,p.edition,p.parent_edition,p.expires,p.revoked,
    (select count(*)::int from delivery_access where parcel=p.id and outcome='retrieved') as reads,
    (select max(at) from delivery_access where parcel=p.id and outcome='retrieved') as last_read,
    coalesce((select json_agg(json_build_object('request',request,'at',at) order by at desc)
      from revision_requests where parcel=p.id),'[]') as requests
    from parcels p join campaigns c on c.id=p.project where c.space=${space}
    and (p.sender=${actor} or ${admin}) and p.edition is not null order by p.created desc limit 100`
}

// Authorize both before touching storage and after the slow read. Revocation,
// sign-out and membership changes can commit while the object is in flight.
export async function access(
  sql: postgres.Sql,
  storage: Storage,
  space: string,
  actor: string,
  session: string,
  id: string,
  edition: string | undefined,
  request?: string,
) {
  const denied = () => {
    throw new HTTPException(403, { message: 'Delivery unavailable. Check the edition and your access.' })
  }
  if (!edition || !fingerprint.safeParse(edition).success) return denied()
  const current = (tx: postgres.TransactionSql) => tx`
    select p.object_id,p.digest from parcels p join campaigns c on c.id=p.project
    join members m on m.space=c.space and m.principal=p.recipient
    join identities i on i.id=m.principal join sessions s on s.principal=i.id
    join members issuer on issuer.space=c.space and issuer.principal=p.sender
    where p.id=${id} and c.space=${space} and p.recipient=${actor} and p.edition=${edition}
    and p.kind in ('listening','backup','private') and not p.revoked and not p.removed
    and p.expires>clock_timestamp() and s.digest=${session} and s.expires>clock_timestamp()
    and i.subject is not null and (i.expires is null or i.expires>clock_timestamp())
    and (m.project is null or m.project=p.project) and m.role in ('reviewer','editor','client')
    and issuer.project is null and issuer.role in ('owner','admin','producer','editor') for share`
  if (request) {
    await sql.begin(async (tx) => {
      if (!(await current(tx)).length) return denied()
      const inserted = await tx`insert into revision_requests(parcel,request) values(${id},${request}) on conflict do nothing returning parcel`
      if (inserted.length) {
        await tx`insert into inbox_events(id,space,project,recipient,kind,part,expires,parcel)
          select gen_random_uuid(),${space},project,sender,'revision',${request},now()+interval '30 days',id
          from parcels where id=${id}`
      }
    })
    return
  }
  const [row] = await sql.begin(async (tx) => await current(tx))
  if (!row?.object_id) return denied()
  const data = new Uint8Array(await storage.get('sealed-' + row.object_id))
  if (checksum(data) !== row.digest)
    throw new HTTPException(503, { message: 'Delivery integrity check failed.' })
  const allowed = await sql.begin(async (tx) => {
    const [live] = await current(tx)
    const ok = live?.object_id === row.object_id && live?.digest === row.digest
    await tx`insert into delivery_access(parcel,actor,outcome) values(${id},${actor},${ok ? 'retrieved' : 'denied'})`
    return ok
  })
  if (!allowed) return denied()
  return data
}
