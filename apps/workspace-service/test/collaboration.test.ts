import { Keypair } from '@stellar/stellar-sdk'
import { transferFixture } from './transfer.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { digest, secret } from '../src/auth.ts'
import { migrate, service, prune } from '../src/service.ts'
import { identify, seal } from '../../studio/src/sealed.ts'

test('verified collaboration, encrypted history and recipient boundaries', async (t) => {
  const [port, password] = process.argv.slice(2)
  assert.match(password!, /^[a-f0-9]{32}$/)
  const sql = postgres({
    host: '127.0.0.1',
    port: Number(port),
    username: 'postgres',
    password,
    database: 'postgres',
  })
  const dir = await mkdtemp(join(tmpdir(), 'stemproof-sync-'))
  t.after(async () => {
    await sql.end()
    await rm(dir, { recursive: true, force: true })
  })
  await migrate(sql)
  const origin = 'https://localhost',
    space = randomUUID(),
    project = randomUUID()
  const orphan = randomUUID()
  await writeFile(join(dir, 'sealed-' + orphan), secret())
  await sql`insert into pending_uploads values(${orphan},now()-interval '2 hours')`
  await prune(sql, {
    put: (id, data) => writeFile(join(dir, id), data),
    get: (id) => readFile(join(dir, id)),
    remove: (id) => rm(join(dir, id), { force: true }),
  })
  await assert.rejects(readFile(join(dir, 'sealed-' + orphan)), { code: 'ENOENT' })
  const api = service(
    sql,
    origin,
    {
      put: (id, data) => writeFile(join(dir, id), data),
      get: (id) => readFile(join(dir, id)),
      remove: (id) => rm(join(dir, id)),
    },
  )
  async function user() {
    const id = randomUUID(),
      token = secret(),
      wallet = Keypair.random().publicKey()
    await sql`insert into identities(id,wallet) values(${id},${wallet})`
    await sql`insert into sessions values(${digest(token)},${id},now()+interval '1 hour')`
    return { id, wallet, cookie: '__Host-sp-session=' + token }
  }
  const owner = await user(),
    player = await user(),
    stranger = await user()
  await sql`insert into spaces values(${space},'Session',${owner.id})`
  await sql`insert into members values(${space},${owner.id},'owner',null)`
  await sql`insert into campaigns values(${project},${space},'Release')`
  const base = 'v1/spaces/' + space + '/',
    revisions = 'v2/spaces/' + space + '/projects/' + project + '/revisions'
  function call(u: typeof owner, path: string, body?: unknown, account = u.id) {
    const binary = body instanceof Uint8Array
    return api.request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        origin,
        cookie: u.cookie,
        'X-StemProof-Account': account,
        'Content-Type': binary ? 'application/octet-stream' : 'application/json',
      },
      body: binary ? body.slice() : JSON.stringify(body),
    })
  }
  const client=await user()
  async function inbox(u: typeof owner) {
    const res = await call(u, 'v1/invitations')
    assert.equal(res.status, 200)
    return (await res.json() as { invitations: { id: string; expires: string }[] }).invitations
  }
  const respond = (u: typeof owner, id: string, decision = 'accept') =>
    call(u, 'v1/invitations/' + id + '/respond', { decision })
  const recipient = await user()
  const other = randomUUID()
  await sql`insert into spaces values(${other},'Other',${recipient.id})`
  await sql`insert into members values(${other},${recipient.id},'owner',null)`
  const retired = { wallet: recipient.wallet, project, access: 'reviewer', link: true }
  assert.equal((await call(owner, base + 'invite', retired)).status, 400)
  assert.equal((await call(owner, base + 'role', { id: recipient.id, access: 'reviewer' })).status, 400)
  await assert.rejects(sql`insert into members values(${space},${recipient.id},'reviewer',${project})`, { code: '23514' })
  await assert.rejects(sql`insert into invites(digest,space,wallet,role,purpose,issuer,expires)
    values(${digest(secret())},${space},${recipient.wallet},'reviewer','wallet',${owner.id},now()+interval '1 hour')`, { code: '23514' })
  const privateInvite = async () => {
    const res = await call(owner, base + 'invite', {
      wallet: recipient.wallet, project, access: 'client',
    })
    assert.equal(res.status, 200)
    const [row] = await inbox(recipient)
    assert.deepEqual(Object.keys(row!).sort(), ['expires','id','inviter','part','project','role','workspace'])
    return { id: row!.id }
  }
  const replaced = await privateInvite()
  const beforeMigration = await inbox(recipient)
  await migrate(sql)
  assert.deepEqual(await inbox(recipient), beforeMigration)
  const revoked = await privateInvite()
  assert.notEqual(replaced.id, revoked.id)
  assert.equal((await respond(recipient, replaced.id)).status, 410)
  await call(owner, base + 'cancel', { id: revoked.id })
  assert.equal((await respond(recipient, revoked.id)).status, 410)
  const expired = await privateInvite()
  await sql`update invites set expires=now() where id=${expired.id}`
  assert.equal((await respond(recipient, expired.id)).status, 410)
  const declined = await privateInvite()
  assert.deepEqual(await inbox(stranger), [])
  assert.equal((await respond(stranger, declined.id)).status, 410)
  assert.equal((await call(recipient, 'v1/invitations/' + declined.id + '/respond', {decision:'accept'}, stranger.id)).status, 412)
  assert.equal((await call(recipient, 'v1/invitations/' + declined.id + '/respond', {decision:'invalid'})).status, 400)
  assert.equal((await respond(recipient, declined.id, 'decline')).status, 200)
  assert.deepEqual(await inbox(recipient), [])
  assert.equal((await sql`select * from inbox_events where space=${space} and kind='declined'`).length, 1)
  const current = await privateInvite()
  const responses = await Promise.all([respond(recipient,current.id), respond(recipient,current.id)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200,410])
  assert.deepEqual(await responses.find(r => r.ok)!.json(), { space, project, role: 'client' })
  assert.deepEqual(await inbox(recipient), [])
  const byLink={project,access:'client',link:true}
  assert.equal((await call(owner,base+'invite',{...byLink,wallet:client.wallet})).status,400)
  const response=await call(owner,base+'invite',byLink)
  assert.equal(response.status,200)
  const {fragment}=await response.json()
  assert.match(fragment,/^#join\/[a-f0-9]{64}$/)
  const code={token:fragment.split('/')[1]}
  assert.deepEqual(await inbox(client),[])
  assert.equal((await call(client,'v1/invitation-preview',code)).status,200)
  assert.equal((await call(client,'v1/accept',code)).status,200)
  assert.equal((await call(client,'v1/accept',code)).status,410)
  assert.equal((await call(client,base+'invite',byLink)).status,403)
  const linkInvite = async (replaces?: string) => (await call(owner,base+'invite',{...byLink,replaces})).json()
  const original = await linkInvite()
  const renewed = await linkInvite(original.id)
  const claim = (fragment: string) => call(stranger,'v1/accept',{token:fragment.slice(6)})
  assert.equal((await claim(original.fragment)).status,410)
  await call(owner,base+'cancel',{id:renewed.id})
  assert.equal((await claim(renewed.fragment)).status,410)
  const race = await Promise.all([user(),user()])
  const fresh = await (await call(owner,base+'invite',byLink)).json()
  const outcomes = await Promise.all(race.map(u=>call(u,'v1/accept',{token:fresh.fragment.slice(6)})))
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,410])
  const invite = async () => {
    assert.equal(
      (
        await call(owner, base + 'invite', {
          wallet: player.wallet,
          access: 'musician',
          project,
          part: 'drums',

        })
      ).status,
      200,
    )
    return (await inbox(player))[0]!.id
  }
  const pending = { wallet: stranger.wallet, access: 'musician', project, part: 'keys' }
  await call(owner, base + 'invite', pending)
  const pendingInbox = await inbox(stranger)
  assert.equal(pendingInbox.length, 1)
  assert.equal((await call(owner, base + 'invite', { ...pending, replaces: null })).status, 409)
  assert.deepEqual(await inbox(stranger), pendingInbox)
  assert.equal((await respond(stranger,pendingInbox[0]!.id,'decline')).status,200)
  const first = await invite()
  assert.equal((await respond(stranger,first)).status,410)
  const second = await invite()
  assert.equal((await respond(player, first)).status, 410)
  await sql`update invites set expires=now() where space=${space}`
  assert.equal((await respond(player, second)).status, 410)
  const third = await invite()
  await call(owner, base + 'cancel', { id: third })
  assert.equal((await respond(player, third)).status, 410)
  const last = await invite()
  assert.equal((await respond(player, last)).status, 200)
  assert.equal((await respond(player, last)).status, 410)
  assert.equal((await call(owner, revisions, undefined, player.id)).status, 412)
  const {record} = await transferFixture(origin, player.id)
  const publicKey = record.key
  const data = await seal(new TextEncoder().encode(project), publicKey, await identify(publicKey))
  const hash = createHash('sha256').update(data).digest('hex')
  const post = revisions + '?operationId=' + randomUUID() + '&expectedRevision=0&digest=' + hash
  const result = await call(owner, post, data)
  assert.equal(result.status, 200)
  assert.deepEqual(await (await call(owner, post, data)).json(), await result.json())
  assert.equal(
    (await call(owner, post.replace(/operationId=[^&]+/, 'operationId=' + randomUUID()), data)).status,
    409,
  )
  assert.equal((await call(player, revisions)).status, 403)
  assert.equal((await call(owner, revisions.replace(space, randomUUID()))).status, 403)
  assert.deepEqual(Buffer.from(await (await call(owner, revisions + '/1')).arrayBuffer()), Buffer.from(data))
  const [saved] = await sql`select object_id from project_revisions where project=${project}`
  await writeFile(join(dir, 'sealed-' + saved!.object_id), secret())
  assert.equal((await call(owner, revisions + '/1')).status, 503)
  assert.equal((await call(player, 'v1/transfer-vault', record)).status, 200)
  const id = randomUUID()
  const share =
    base +
    'share?' +
    new URLSearchParams({
      id,
      project,
      recipient: player.id,
      key: digest(publicKey),
      kind: 'request',
      part: 'drums',
      digest: hash,
    })
  assert.equal((await call(owner, share.replace('drums', 'bass'), data)).status, 403)
  for (let i = 0; i < 2; i++) assert.equal((await call(owner, share, data)).status, 200)
  const url = base + 'download?id=' + id
  assert.equal((await call(stranger, url)).status, 403)
  assert.equal((await call(player, url)).status, 200)
  await call(owner, base + 'remove', { id: player.id, project })
  assert.equal((await call(player, url)).status, 403)
})
