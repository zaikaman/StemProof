import { supervisor } from './supervisor.ts'
import { supervisorConfig } from './config.ts'
import { TESTNET, ARRANGEMENT, HISTORICAL_ARRANGEMENT as previous } from '../../../packages/stellar/src/deployment.ts'
import type postgres from 'postgres'
import { catalog, seedArrangementStems, type Storage } from './catalog.ts'
import { hostedReceipts } from './hostedReceipts.ts'

export async function workspace(sql:postgres.Sql,storage:Storage,origin:string,signal:AbortSignal) {
  await seedArrangementStems(sql, storage)
  const app = catalog(sql, storage, origin)

  const collector = await hostedReceipts(sql, origin, signal)
  const arrangements = catalog(sql, storage, origin, ARRANGEMENT)
  const historical = catalog(sql, storage, origin, previous)
  const historicalCollector = await hostedReceipts(sql, origin, signal, {profile:previous.epoch, checkout:previous.checkout})
  const newCollector = await hostedReceipts(sql, origin, signal, {profile:ARRANGEMENT.epoch,checkout:ARRANGEMENT.checkout})
  app.all('/api/v3/history/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
    if (!/^\/api\/v2\/(orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(url.pathname)) return c.notFound()
    return historical.fetch(new Request(url, c.req.raw))
  })
  app.route('/api/v3/supervisor', supervisor(sql, origin, supervisorConfig(), signal))
  app.all('/api/v3/*', c => {
    const url = new URL(c.req.url)
    url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
    return arrangements.fetch(new Request(url, c.req.raw))
  })
  const collectors = new Map<string, typeof collector>([
    [TESTNET.epoch, collector], [ARRANGEMENT.epoch, newCollector], [previous.epoch, historicalCollector],
  ])
  app.all('/v1/receipts/:profile/*', c => collectors.get(c.req.param('profile'))?.fetch(c.req.raw) ?? c.notFound())
  return app
}
