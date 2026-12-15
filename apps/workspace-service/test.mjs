import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { service, migrate, prune } from './src/service.ts'
import { digest, secret } from './src/auth.ts'
import { generate, seal, identify, unseal } from '../studio/src/sealed.ts'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('Workspace invitations, authorization, encrypted transfer, version conflict and revocation', async (t) => {
  const [port, password] = process.argv.slice(2)
  assert.match(password, /^[a-f0-9]{32}$/)
  const connect = () => postgres({
    host: '127.0.0.1',
    port: Number(port),
    username: 'postgres',
    password,
    database: 'postgres',
  })
  let sql = connect()
  const dir = await mkdtemp(join(tmpdir(), 'stemproof-'))
  t.after(async () => {
    await sql.end()
    await rm(dir, { recursive: true, force: true })
  })
  await migrate(sql)
  await migrate(sql)
  const outbox = []
  const storage = {
    put: (id, b) => writeFile(join(dir, id), b),
    get: (id) => readFile(join(dir, id)),
    remove: (id) => rm(join(dir, id), { force: true }),
  }
  const origin = 'https://localhost'
  const createApi = () => service(sql, origin, undefined, storage, async (address, message) =>
    outbox.push({ address, message }),
  )
  let api = createApi()
  async function user() {
    const key = secret()
    const [row] =
      await sql`insert into identities(subject,email) values(${randomUUID()},${randomUUID() + '@example.test'}) returning id`
    await sql`insert into sessions values(${digest(key)},${row.id},now()+interval '1 hour')`
    return '__Host-sp-session=' + key
  }
  const owner = await user(),
    other = await user()
  const call = (cookie, path, body, source = origin) =>
    api.request(origin + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie,
        origin: source,
        'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
      },
      body: body instanceof Uint8Array ? body : JSON.stringify(body),
    })
  const id = randomUUID(),
    project = randomUUID(),
    prefix = 'spaces/' + id + '/'
  assert.equal((await call('', 'me')).status, 401)
  assert.equal((await call(owner, 'spaces', { id, name: 'Trial' }, 'https://example.test')).status, 403)
  assert.equal((await call(owner, 'spaces', { id, name: 'Trial' })).status, 200)
  // Simulate an older schema before a cold service restart.
  await sql`drop index parcel_recipient`
  await sql.end()
  sql = connect()
  await migrate(sql)
  api = createApi()
  assert.ok((await sql`select to_regclass('parcel_recipient') as restored`)[0].restored)
  assert.equal((await call(owner, prefix + 'overview')).status, 200)
  assert.equal((await call(other, prefix + 'overview')).status, 403)
  const capabilities = await call('', 'capabilities')
  assert.equal(capabilities.status, 200)
  assert.equal((await capabilities.json()).collaboration, true)
  assert.equal((await call(owner, prefix + 'project', { id: project, version: 0, name: 'One' })).status, 200)
  assert.equal((await call(owner, prefix + 'project', { id: project, version: 2, name: 'Two' })).status, 409)
  assert.equal(
    (await call(owner, prefix + 'project', { id: randomUUID(), version: 0, name: 'Other' })).status,
    200,
  )
  assert.equal(
    (await call(owner, prefix + 'invite', { access: 'musician', project, email: 'guest@example.test' }))
      .status,
    200,
  )
  const token = outbox[0].message.split('#join/')[1]
  const result = await call('', 'accept', { token })
  assert.equal(result.status, 200)
  const guest = result.headers.get('set-cookie').split(';')[0]
  assert.equal((await call('', 'accept', { token })).status, 410)
  assert.equal((await call(guest, prefix + 'overview').then((r) => r.json())).projects.length, 1)
  assert.equal(
    (await call(guest, prefix + 'project', { id: project, version: 1, name: 'Changed' })).status,
    403,
  )
  const account = await call(other, 'me').then((r) => r.json())
  const invite = { access: 'editor', project: null, email: account.email }
  assert.equal((await call(owner, prefix + 'invite', invite)).status, 200)
  const memberToken = outbox.at(-1).message.split('#join/')[1]
  assert.equal((await call(owner, 'accept', { token: memberToken })).status, 401)
  assert.equal((await call(other, 'accept', { token: memberToken })).status, 200)
  assert.equal((await call(other, prefix + 'invite', invite)).status, 403)
  assert.equal((await call(owner, prefix + 'role', { id: account.id, access: 'producer' })).status, 200)
  assert.equal(
    (await call(other, prefix + 'project', { id: project, version: 1, name: 'Updated' })).status,
    200,
  )
  assert.equal((await call(other, prefix + 'role', { id: account.id, access: 'admin' })).status, 403)
  assert.equal((await call(guest, 'spaces', { id: randomUUID(), name: 'Forbidden' })).status, 403)
  const pass = secret()
  const keys = await generate(pass)
  const key = keys.publicKey
  assert.equal((await call(guest, 'key', { key })).status, 200)
  const bytes = await readFile(new URL('../../fixtures/briefs/a.json', import.meta.url))
  const fp = await identify(key)
  await assert.rejects(seal(bytes, key, secret()))
  const cipher = await seal(bytes, key, fp)
  const recipient = (await call(guest, 'me').then((r) => r.json())).id
  const parcel = randomUUID()
  const query = new URLSearchParams({ id: parcel, recipient, project, kind: 'request', key: digest(key) })
  const invalid = new URLSearchParams(query)
  invalid.set('kind', 'private')
  assert.equal((await call(owner, prefix + 'share?' + invalid, cipher)).status, 403)
  invalid.set('kind', 'request')
  invalid.set('key', secret())
  assert.equal((await call(owner, prefix + 'share?' + invalid, cipher)).status, 403)
  assert.equal((await call(owner, prefix + 'share?' + query, cipher)).status, 200)
  assert.equal((await call(owner, prefix + 'share?' + query, cipher)).status, 409)
  const url = prefix + 'download?id=' + parcel
  assert.equal((await call(other, url)).status, 403)
  const received = new Uint8Array(await call(guest, url).then((r) => r.arrayBuffer()))
  await assert.rejects(unseal(received, keys.privateKey, secret()))
  assert.deepEqual(Buffer.from(await unseal(received, keys.privateKey, pass)), bytes)
  received[received.length - 4] ^= 1
  await assert.rejects(unseal(received, keys.privateKey, pass))
  assert.equal((await call(owner, prefix + 'revoke', { id: parcel })).status, 200)
  assert.equal((await call(guest, url)).status, 403)
  await sql`update parcels set expires=now()-interval '1 second'`
  await prune(sql, storage)
  await assert.rejects(storage.get(parcel))
  assert.equal((await call(owner, prefix + 'remove', { id: recipient })).status, 200)
  assert.equal((await call(guest, prefix + 'overview')).status, 403)
  assert.equal((await call(other, 'logout', {})).status, 200)
  assert.equal((await call(other, 'me')).status, 401)
})
