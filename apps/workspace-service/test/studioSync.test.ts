import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Keypair } from '@stellar/stellar-sdk'
import { createNonce } from '../src/authNonce.ts'
import { studioSync, pruneStudio } from '../src/studioSync.ts'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'

test('private workspace, optimistic saves, upload ownership, retention and logout', async t => {
  const pg = await startDisposablePostgres()
  t.after(() => pg.stop())
  await pg.applySchemas()
  const storage = await createTempStorage()
  t.after(() => storage.cleanup())
  const scope = {
    origin: 'http://localhost',
    networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
    epoch: 'testnet-p30-20261218-v2-1',
  }
  const app = studioSync(pg.sql, storage, scope)
  const keys = new Map<string, string>()
  async function login(pair: Keypair) {
    const wallet = pair.publicKey()
    const { challengeText, nonceId } = await createNonce(pg.sql, { wallet, action: 'sync_workspace', resourceId: wallet }, scope)
    const body = JSON.stringify({ wallet, nonceId, signature: Buffer.from(pair.signMessage(Buffer.from(challengeText))).toString('hex') })
    const open = () => app.request('/open', { method: 'POST', body })
    const response = await open()
    assert.equal(response.status, 200)
    assert.equal((await open()).status, 403)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const { token, workspaceKey } = await response.json()
    assert.match(workspaceKey, /^[a-f0-9]{64}$/)
    if (keys.has(wallet)) assert.equal(workspaceKey, keys.get(wallet))
    else assert.ok(![...keys.values()].includes(workspaceKey))
    keys.set(wallet, workspaceKey)
    return (path: string, data?: string) => app.request(path, {
      headers: { Authorization: 'Bearer ' + token }, ...(data !== undefined ? { method: 'POST', body: data } : {}),
    })
  }
  const owner = Keypair.random()
  const a = await login(owner), other = await login(Keypair.random())
  assert.equal((await app.request('/state')).status, 401)
  const bytes = 'encrypted recording'.repeat(3)
  const { id } = await (await a('/objects', bytes)).json()
  const save = (revision: number, objects: string[]) => JSON.stringify({ revision, objects, envelope: 'x'.repeat(80) })
  assert.equal((await other('/state', save(0, [id]))).status, 400)
  assert.equal((await a('/state', save(0, [id]))).status, 200)
  assert.equal((await other('/objects/' + id)).status, 404)
  const second = await login(owner)
  assert.equal(await (await second('/objects/' + id)).text(), bytes)
  assert.equal((await second('/state', save(0, []))).status, 409)
  assert.equal((await (await second('/state')).json()).revision, 1)
  assert.equal((await a('/state', save(1, []))).status, 200)
  await pg.sql`update studio_objects set discard_after=now() where id=${id}`
  await pruneStudio(pg.sql, storage)
  await assert.rejects(storage.get('studio/' + id + '.stpf'))
  await a('/close', '')
  assert.equal((await a('/state')).status, 401)
})
