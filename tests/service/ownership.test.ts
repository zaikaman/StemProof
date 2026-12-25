import { createHash } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import { expect, test, vi } from 'vitest'
import { dashboardCatalog } from '../setup/dashboard'

test('private ownership queue separates reports, moderation and reporter outcomes', async () => {
  const { app, db, sql } = await dashboardCatalog()
  const reporter = Keypair.random(),
    other = Keypair.random(),
    operator = Keypair.random()
  const post = (path: string, data: unknown) =>
    app.request('/api/v2/' + path, { method: 'POST', body: JSON.stringify(data) })
  const hash = (data: string) => createHash('sha256').update(data).digest('hex')
  async function proof(pair: typeof reporter, action: string, resourceId = pair.publicKey()) {
    const wallet = pair.publicKey()
    const { nonceId, challengeText } = await (await post('auth/nonce', { wallet, action, resourceId })).json()
    return { nonceId, wallet, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') }
  }
  try {
    const [{ id }] = await (await app.request('/api/v2/stems')).json()
    const statement = 'Private concern'
    const submit = async () =>
      post('stems/' + id + '/report', {
        statement,
        ...(await proof(reporter, 'report_recording', id + '/' + hash(statement))),
      })
    const item = await (await submit()).json()
    expect(item.id).toBeTruthy()
    expect((await submit()).status).toBe(409)
    const queue = async (pair: typeof reporter) => post('reports/queue', await proof(pair, 'review_reports'))
    vi.stubEnv('REPORT_OPERATORS', '')
    expect((await queue(operator)).status).toBe(403)
    vi.stubEnv('REPORT_OPERATORS', operator.publicKey())
    expect((await queue(other)).status).toBe(403)
    expect(await (await queue(operator)).json()).toMatchObject([{ id: item.id, statement }])
    for (const [path, action, pair] of [
      ['reports', 'list_reports', reporter],
      ['reports/queue', 'review_reports', operator],
    ] as const) {
      const page = await post(path, { ...(await proof(pair, action)), limit: 1, offset: 0 })
      expect(page.status, path).toBe(200)
      expect(page.headers.get('X-Total-Count')).toBe('1')
      expect(page.headers.get('X-Has-More')).toBe('0')
      const data = await page.json()
      expect(data.reports ?? data).toMatchObject([{ id: item.id }])
      const next = await post(path, { ...(await proof(pair, action)), offset: 1 })
      const end = await next.json()
      expect(end.reports ?? end).toEqual([])
    }
    const resolution = 'Contact the publisher',
      internal = 'Operator only'
    const close = async (pair: typeof reporter) =>
      post('reports/' + item.id + '/close', {
        resolution,
        internal,
        ...(await proof(pair, 'close_report', item.id + '/' + hash(JSON.stringify([resolution, internal])))),
      })
    expect((await close(reporter)).status).toBe(403)
    expect((await close(operator)).status).toBe(200)
    expect((await close(operator)).status).toBe(409)
    expect(await (await queue(operator)).json()).toEqual([])
    const mine = async (pair: typeof reporter) => (await post('reports', await proof(pair, 'list_reports'))).json()
    expect((await mine(other)).reports).toEqual([])
    const response = await mine(reporter)
    expect(response.reports).toMatchObject([{ id: item.id, resolution }])
    expect(JSON.stringify(response)).not.toContain(internal)
    expect(JSON.stringify(response)).not.toContain(statement)
    const [record] =
      await sql`select reviewed_by,reviewed_at,internal_note from recording_reports where id=${item.id}`
    expect(record).toMatchObject({ reviewed_by: operator.publicKey(), internal_note: internal })
    expect(record?.reviewed_at).toBeTruthy()
    expect((await submit()).status).toBe(201)
  } finally {
    vi.unstubAllEnvs()
    await db.close()
  }
}, 30000)
