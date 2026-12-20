import { ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'
import type postgres from 'postgres'
import { catalog, seedArrangementStems, type Storage } from './catalog.ts'
import { hostedReceipts } from './hostedReceipts.ts'

export async function workspace(sql:postgres.Sql,storage:Storage,origin:string,signal:AbortSignal) {
  await seedArrangementStems(sql, storage)
  const app = catalog(sql, storage, origin)

  const collector = await hostedReceipts(sql, origin, signal)
  const arrangements = catalog(sql, storage, origin, ARRANGEMENT)
  const newCollector = await hostedReceipts(sql, origin, signal, {profile:ARRANGEMENT.epoch,checkout:ARRANGEMENT.checkout})
  app.all('/api/v3/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
    return arrangements.fetch(new Request(url, c.req.raw))
  })
  app.all('/v1/receipts/:profile/*', c => (c.req.param('profile') === ARRANGEMENT.epoch ? newCollector : collector).fetch(c.req.raw))
  return app
}
