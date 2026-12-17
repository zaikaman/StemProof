import { transferFixture } from './test/transfer.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { Keypair } from '@stellar/stellar-sdk'
import { service, migrate, prune } from './src/service.ts'
import { digest, secret } from './src/auth.ts'
import { seal, identify, unseal } from '../studio/src/sealed.ts'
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
  const storage = {
    put: (id, b) => writeFile(join(dir, id), b),
    get: (id) => readFile(join(dir, id)),
    remove: (id) => rm(join(dir, id), { force: true }),
  }
  const origin = 'https://localhost'
  const createApi = () => service(sql, origin, storage)
  let api = createApi()
  const call = (cookie, path, body, source = origin, account) =>
    api.request(origin + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie,
        origin: source,
        ...(account && { 'X-StemProof-Account': account }),
        'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
      },
      body: body instanceof Uint8Array ? body : JSON.stringify(body),
    })
  const id = randomUUID(),
    project = randomUUID(),
    prefix = 'spaces/' + id + '/'
  assert.equal((await call('', 'me')).status, 401)
  async function user(pair = Keypair.random(), signer = pair, expire = false) {
    const wallet = pair.publicKey()
    const response = await call('', 'login/challenge', {wallet})
    assert.equal(response.status,200)
    const { nonce } = await response.json()
    const flow = response.headers.get('set-cookie').split(';')[0]
    const signature = Buffer.from(signer.signMessage(Buffer.from(['StemProof: sign in',origin,'Stellar Testnet',wallet,nonce].join('\n')))).toString('hex')
    if (expire) await sql`update wallet_logins set expires=now() where nonce=${nonce}`
    const login = await call(flow,'login',{signature})
    assert.equal((await call(flow,'login',{signature})).status,401)
    if (expire || signer !== pair) return assert.equal(login.status,401)
    assert.equal(login.status,200)
    return login.headers.getSetCookie().find(v=>v.startsWith('__Host-sp-session=')).split(';')[0]
  }
  assert.equal((await call('', 'login/challenge',{wallet:'invalid'})).status,400)
  await user(Keypair.random(),Keypair.random())
  const pair = Keypair.random()
  await user(pair,pair,true)
  const initial = await user(pair), owner = await user(), other = await user()
  const me = async cookie => (await call(cookie,'me')).json()
  assert.equal((await me(initial)).id,(await me(await user(pair))).id)
  const renewed = await call(initial, 'renew', {})
  assert.equal(renewed.status, 200)
  const rotated = renewed.headers.get('set-cookie').split(';')[0]
  assert.equal((await call(initial, 'me')).status, 401)
  const profile = { displayName: 'River', setup: 'backup' }
  assert.equal((await call(rotated, 'profile', { ...profile, role: 'owner' })).status, 400)
  assert.equal((await call(rotated, 'profile', profile)).status, 200)
  assert.deepEqual((await (await call(rotated, 'me')).json()).profile, profile)
  assert.equal((await call(rotated, 'spaces/' + id + '/overview')).status, 403)
  await sql`update sessions set expires=now() where digest=${digest(rotated.split('=')[1])}`
  assert.equal((await call(rotated, 'renew', {})).status, 401)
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
  const guest = await user()
  const {fragment} = await (await call(owner,prefix+'invite',{access:'musician',project,part:'drums',link:true})).json()
  const token = fragment.slice(6)
  assert.equal((await call('', 'accept', {token})).status,401)
  assert.equal((await call(guest, 'accept', {token})).status,200)
  assert.equal((await call(guest, 'accept', {token})).status,410)
  assert.equal((await call(guest, prefix + 'overview').then((r) => r.json())).projects.length, 1)
  assert.equal(
    (await call(guest, prefix + 'project', { id: project, version: 1, name: 'Changed' })).status,
    403,
  )
  const player = await user()
  const wallet = (await (await call(player, 'me')).json()).wallet
  const second = randomUUID()
  await call(owner, prefix + 'project', { id: second, name: 'Second', version: 0 })
  assert.equal((await call(owner, prefix + 'invite', { wallet, access: 'reviewer', project: second })).status, 400)
  for (const scope of [project, second]) {
    const invitation = await (await call(owner, prefix+'invite',{wallet, access:'musician',part:'bass',project:scope})).json()
    assert.equal((await call(player,'invitations/'+invitation.id+'/respond',{decision:'accept'})).status,200)
  }
  assert.equal((await (await call(player, 'me')).json()).spaces.length, 2)
  assert.equal((await call(player, prefix + 'overview')).status, 403)
  const scoped = await (await call(player, prefix + 'overview?scope=' + second)).json()
  assert.deepEqual(scoped.projects.map(p => p.id), [second])
  assert.equal((await call(player, prefix + 'project?scope=' + second, { id: project, name: 'Other', version: 1 })).status, 403)
  const playerId = (await (await call(player, 'me')).json()).id
  assert.equal((await call(owner, prefix + 'remove', { id: playerId, project: second })).status, 200)
  assert.equal((await call(player, prefix + 'overview?scope=' + second)).status, 403)
  assert.equal((await call(player, prefix + 'overview?scope=' + project)).status, 200)
  assert.equal((await api.request(origin + '/api/v1/me', {
    headers: { cookie: owner, 'X-StemProof-Account': playerId }
  })).status, 412)
  const account = await call(other, 'me').then((r) => r.json())
  const invite = { access: 'editor', project: null, wallet: account.wallet }
  assert.equal((await call(owner, prefix + 'invite', invite)).status, 200)
  const [invitation] = (await (await call(other,'invitations')).json()).invitations
  const respond = cookie => call(cookie,'invitations/'+invitation.id+'/respond',{decision:'accept'})
  assert.equal((await respond(owner)).status,410)
  assert.equal((await respond(other)).status,200)
  assert.equal((await call(other, prefix + 'invite', invite)).status, 403)
  assert.equal((await call(owner, prefix + 'role', { id: account.id, access: 'producer' })).status, 200)
  assert.equal(
    (await call(other, prefix + 'project', { id: project, version: 1, name: 'Updated' })).status,
    200,
  )
  assert.equal((await call(other, prefix + 'role', { id: account.id, access: 'admin' })).status, 403)
  const recipient = (await call(guest, 'me').then(r => r.json())).id
  const {pass, record} = await transferFixture(origin, recipient)
  const key = record.key
  assert.equal((await call(guest, 'transfer-vault', record, origin, recipient)).status, 200)
  const bytes = await readFile(new URL('../../fixtures/briefs/a.json', import.meta.url))
  const fp = await identify(key)
  await assert.rejects(seal(bytes, key, secret()))
  const cipher = await seal(bytes, key, fp)
  await assert.rejects(unseal(cipher, key, guest))
  const parcel = randomUUID()
  const query = new URLSearchParams({ id: parcel, recipient, project, part:'drums', kind: 'request', key: digest(key) })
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
  await assert.rejects(unseal(received, record.encrypted, secret()))
  assert.deepEqual(Buffer.from(await unseal(received, record.encrypted, pass)), bytes)
  received[received.length - 4] ^= 1
  await assert.rejects(unseal(received, record.encrypted, pass))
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
