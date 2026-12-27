import type postgres from 'postgres'
import { createHash } from 'node:crypto'
import { CATALOG as ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'
import { revision, processing, valid } from '../../studio/src/supervisor/clap.ts'
import type { Storage } from './catalog.ts'

export async function vectors(sql: postgres.Sql) {
  const rows = await sql`select s.id,v.embedding from catalog_stems s join preview_vectors v
    on v.listing=s.id and s.preview_sha256=v.checksum
    where s.active and s.checkout_contract=${ARRANGEMENT.checkout} and s.network_id=${ARRANGEMENT.networkId}
      and s.valid_from<=extract(epoch from now()) and s.valid_until>extract(epoch from now())
      and v.revision=${revision} and v.processing=${processing} order by s.id limit 250`
  return { revision, processing, rows: rows.filter((r) => valid(r.embedding)) }
}

export async function refreshVectors(
  sql: postgres.Sql,
  storage: Storage,
  encode: (pcm: Float32Array) => Promise<number[]>,
) {
  const rows = await sql`select s.id,s.preview_sha256,s.channels,s.frames from catalog_stems s
    where s.active and s.checkout_contract=${ARRANGEMENT.checkout} and s.network_id=${ARRANGEMENT.networkId}
      and s.preview_sha256 is not null and s.preview_object_key='previews/'||s.id::text||'.wav'
      and s.valid_from<=extract(epoch from now()) and s.valid_until>extract(epoch from now())
      and not exists (select 1 from preview_vectors v where v.listing=s.id and v.checksum=s.preview_sha256
        and v.revision=${revision} and v.processing=${processing}) order by s.id`
  let failures = 0
  for (const row of rows) {
    try {
      const bytes = await storage.get('previews/' + row.id + '.wav')
      if (
        createHash('sha256').update(bytes).digest('hex') !== row.preview_sha256 ||
        bytes.length !== 44 + 2 * row.frames * row.channels ||
        ![1, 2].includes(row.channels)
      )
        throw Error()
      const pcm = new DataView(bytes.buffer, bytes.byteOffset + 44, bytes.length - 44)
      const input = Float32Array.from({ length: row.frames }, (_, i) =>
        row.channels === 1
          ? pcm.getInt16(i * 2, true) / 32768
          : (pcm.getInt16(i * 4, true) + pcm.getInt16(i * 4 + 2, true)) / 65536,
      )
      const v = await encode(input)
      if (!valid(v)) throw Error()
      await sql`insert into preview_vectors(listing,checksum,revision,processing,embedding)
        select id,preview_sha256,${revision},${processing},${'{' + v.join(',') + '}'}::real[] from catalog_stems
        where id=${row.id} and active and preview_sha256=${row.preview_sha256}
        on conflict(listing,revision,processing) do update set checksum=excluded.checksum,embedding=excluded.embedding`
    } catch {
      failures++
    }
  }
  return { attempted: rows.length, failures }
}
