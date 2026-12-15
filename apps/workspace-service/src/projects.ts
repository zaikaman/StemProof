import { createHash, randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { Conflict } from './enrollment.ts'
import type { Storage } from './service.ts'

export const checksum = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const write = z.strictObject({
  expectedRevision: z.coerce.number().int().nonnegative(),
  operationId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export async function reserve(sql: postgres.Sql) {
  const id = randomUUID()
  await sql`insert into pending_uploads(id) values(${id})`
  return id
}

export async function publish(tx: postgres.TransactionSql, storage: Storage, id: string, bytes: Uint8Array) {
  const reserved = await tx`delete from pending_uploads where id=${id} returning id`
  if (!reserved.length) throw new HTTPException(410, { message: 'Upload expired. Retry the transfer.' })
  await storage.put('sealed-' + id, bytes)
}

export async function snapshot(
  sql: postgres.Sql,
  storage: Storage,
  actor: string,
  space: string,
  project: string,
  version: string | undefined,
  query: Record<string, string | undefined>,
  data?: Uint8Array,
) {
  const object = data ? await reserve(sql) : undefined
  return sql.begin(async (tx) => {
    const [grant] = await tx`select c.id from campaigns c join members m on c.space=m.space
      where c.space=${space} and c.id=${project} and m.principal=${actor}
      and m.project is null and m.role in ('owner','admin','producer') for update of c,m`
    if (!grant) throw new HTTPException(403, { message: 'Private project access required.' })
    const [head] = await tx`select revision,digest from project_revisions
      where project=${project} and actor=${actor} order by revision desc limit 1`
    const current = head?.revision ?? 0
    if (!data) {
      if (!version) return { revision: current, digest: head?.digest ?? null }
      const [row] = await tx`select object_id,digest from project_revisions where project=${project}
        and actor=${actor} and revision=${z.coerce.number().int().positive().parse(version)}`
      if (!row) throw new HTTPException(403, { message: 'Version unavailable.' })
      const bytes = await storage.get('sealed-' + row.object_id)
      if (checksum(bytes) !== row.digest)
        throw new HTTPException(503, { message: 'Stored version failed integrity check.' })
      return new Uint8Array(bytes)
    }
    const { expectedRevision, operationId, digest } = write.parse(query)
    if (version || data.length < 64 || checksum(data) !== digest)
      throw new HTTPException(400, { message: 'Invalid encrypted snapshot.' })
    const [prior] = await tx`select revision,digest,created from project_revisions
      where project=${project} and actor=${actor} and operation=${operationId}`
    if (prior) {
      if (prior.digest !== digest || prior.revision !== expectedRevision + 1) throw new Conflict(current)
      if (Date.now() - prior.created.getTime() > 604800000)
        throw new HTTPException(410, { message: 'Reopen the latest version.' })
      if (object) await tx`delete from pending_uploads where id=${object}`
      return { revision: prior.revision, digest }
    }
    if (expectedRevision !== current) throw new Conflict(current)
    const revision = current + 1
    if (!object) throw Error('Missing upload reservation')
    await publish(tx, storage, object, data)
    await tx`insert into project_revisions(space,project,actor,revision,operation,object_id,digest)
      values(${space},${project},${actor},${revision},${operationId},${object},${digest})`
    return { revision, digest }
  })
}
