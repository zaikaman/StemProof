import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { connectedSetup } from '../../../tests/e2e/trust-browser.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import postgres from 'postgres'
import { Keypair } from '@stellar/stellar-sdk'
import { digest, secret } from '../src/auth.ts'
import { migrate, service } from '../src/service.ts'
import { localAuthority } from './local-authority.mjs'
import { authenticate, proofBytes, canonical } from '../../../packages/ui/src/managedTrust.ts'
import { TESTNET_IDENTITY as network } from '../../../packages/stellar/src/identity.ts'

test('isolated authority verifies four accounts and three destinations before signing', async (t) => {
  const [port, password] = process.argv.slice(2)
  assert.match(password!, /^[a-f0-9]{32}$/)
  const sql = postgres({
    host: '127.0.0.1',
    port: Number(port),
    username: 'postgres',
    password,
    database: 'postgres',
  })
  t.after(() => sql.end())
  await migrate(sql)
  await sql.unsafe(await readFile('apps/signing-service/grants.sql', 'utf8')).simple()
  const space = randomUUID(),
    project = randomUUID(),
    origin = 'https://localhost'
  async function member(role: string, part: string | null = null) {
    const id = randomUUID(),
      token = secret()
    await sql`insert into identities(id,subject,email) values(${id},${randomUUID()},${id + '@example.test'})`
    await sql`insert into sessions values(${digest(token)},${id},now()+interval '1 hour')`
    if (role === 'owner') {
      await sql`insert into spaces values(${space},'Studio',${id})`
      await sql`insert into campaigns values(${project},${space},'Mix')`
    }
    await sql`insert into members values(${space},${id},${role},${role === 'owner' ? null : project},${part})`
    return '__Host-sp-session=' + token
  }
  const owner = await member('owner'),
    client = await member('client')
  const profile = {
    issuer: 'test-' + randomUUID(),
    publicKey: '',
    validators: await readFile('fixtures/trust/validators.toml', 'utf8'),
    expires: Date.now() + 3600000,
    firstLedger: network.firstLedger,
    lastLedger: network.firstLedger + 100,
  }
  const { send, configure } = await localAuthority(t, port, password, profile)
  assert.equal((await send('{}', '')).status, 403)
  assert.equal((await send('{}', secret())).status, 403)
  assert.equal((await send('{')).status, 403)
  assert.equal((await send('x'.repeat(32769))).status, 413)
  const api = service(sql, origin, undefined!, undefined!, undefined!, profile)
  let revision = 0
  const path = origin + '/api/v2/spaces/' + space + '/projects/' + project + '/'
  async function request(cookie: string, op: string, fields?: object, status = 200) {
    const response = await api.request(path + op, {
      method: fields ? 'POST' : 'GET',
      headers: { origin, cookie, 'content-type': 'application/json' },
      ...(fields && {
        body: JSON.stringify({ ...fields, operationId: randomUUID(), expectedRevision: revision }),
      }),
    })
    const data = await response.json()
    assert.equal(response.status, status, op + ' ' + JSON.stringify(data))
    if (status === 200 && data.revision) revision = data.revision
    return data
  }
  assert.equal((await send('{}')).status, 403)
  await request(owner, 'activate', {}, 400)
  const brief = JSON.parse(await readFile('fixtures/briefs/a.json', 'utf8'))
  await request(owner, 'confirm', { brief }, 403)
  await request(client, 'confirm', { brief })
  await request(client, 'confirm', { brief }, 409)
  let drums = '',
    bindingId = ''
  for (const part of ['Editor', 'drums', 'bass', 'keys']) {
    const editor = part === 'Editor',
      cookie = editor ? owner : await member('musician', part)
    const key = Keypair.random(),
      wallet = part === 'bass' ? Keypair.random() : key
    const c = await request(cookie, 'challenges', {
      network: 'testnet',
      role: editor ? 'editor' : 'musician',
      part,
      purpose: 'enroll',
      publicKey: Buffer.from(key.rawPublicKey()).toString('hex'),
      payout: editor ? null : wallet.publicKey(),
    })
    const b = await request(cookie, 'bindings', {
      challengeId: c.id,
      subjectProof: c.subjectProof,
      keyProof: Buffer.from(key === wallet
        ? key.signMessage(Buffer.from(proofBytes(editor ? 'key' : 'payout', c.statement)))
        : key.sign(Buffer.from(proofBytes('key', c.statement)))).toString('hex'),
      payoutProof: editor
        ? null
        : Buffer.from(wallet.signMessage(Buffer.from(proofBytes('payout', c.statement)))).toString('hex'),
      payoutFormat: 'sep53',
    })
    assert.equal(b.status, 'verified')
    if (part === 'drums') {
      drums = cookie
      bindingId = b.id
    }
  }
  await request(drums, 'activate', {}, 403)
  // A valid workspace session must not rescue a corrupted wallet proof.
  const [proof] = await sql`select payout_proof from enrollment_proofs where binding=${bindingId}`
  await sql`update enrollment_proofs set payout_proof=${secret() + secret()} where binding=${bindingId}`
  await request(owner, 'activate', {}, 503)
  const pending = await request(owner, 'trust')
  assert.equal(pending.history.length, 0)
  assert.equal(pending.revision, 5)
  await sql`update enrollment_proofs set payout_proof=${proof!.payout_proof} where binding=${bindingId}`
  const [key] = await sql`select key_proof from enrollment_proofs where binding=${bindingId}`
  await sql`update enrollment_proofs set key_proof=${secret() + secret()} where binding=${bindingId}`
  await request(owner, 'activate', {}, 503)
  await sql`update enrollment_proofs set key_proof=${key.key_proof} where binding=${bindingId}`
  for (const change of [{ publicKey: secret() }, { expires: new Date(Date.now() - 1000).toISOString() }]) {
    await configure(change)
    await request(owner, 'activate', {}, 503)
  }
  assert.throws(() => configure({ reviewer: randomUUID() }))
  assert.throws(() => configure({ validatorDigest: secret() }))
  assert.throws(() => configure({ deploymentDigest: secret() }))
  await configure({}, true)
  await request(owner, 'activate', {}, 503)
  await configure({})
  const result = await request(owner, 'activate', {})
  const route = 'policies/' + result.id + '?revision=' + result.revision
  const packet = await request(client, route)
  const managed = await authenticate(packet, [profile], { space, project }, false)
  const verify = (input: unknown, mode = 'current') =>
    spawnSync(
      process.execPath,
      ['apps/signing-service/verify.mjs', profile.issuer, profile.publicKey, space, project, mode],
      { input: JSON.stringify(input) },
    ).status
  await assert.rejects(authenticate(packet, [{ ...profile, publicKey: secret() }], { space, project }, false))
  await assert.rejects(authenticate(packet, [profile], { space, project: randomUUID() }, false))
  assert.equal(verify(packet), 0)
  assert.equal(verify({ ...packet, signature: secret() + secret() }), 1)
  assert.equal(managed.packet.payload.brief, canonical(brief))
  assert.equal(JSON.parse(packet.payload.policy).signers.length, 4)
  assert.equal((await send(canonical({ ...packet.payload, brief: '{}' }))).status, 403)
  assert.equal((await send(canonical({ ...packet.payload, policy: '{}' }))).status, 403)
  for (const change of [
    { network: 'mainnet' },
    { project: randomUUID() },
    { revision: 99 },
    { validators: '' },
  ])
    assert.equal((await send(canonical({ ...packet.payload, ...change }))).status, 403)
  await connectedSetup(
    { space, project },
    { issuer: profile.issuer, publicKey: profile.publicKey },
    owner,
    async (r) => api.request(r),
  )
  revision = (await request(owner, 'trust')).revision
  await request(client, 'snapshots', { policyId: result.id })
  const refreshed = await request(client, route)
  assert.equal(refreshed.payload.policy, packet.payload.policy)
  assert.ok(refreshed.payload.asOf > packet.payload.asOf)
  await request(
    owner,
    'revocations',
    { bindingId, effectiveAt: new Date().toISOString(), reasonCode: 'withdrawn' },
    403,
  )
  await request(drums, 'revocations', {
    bindingId,
    effectiveAt: new Date().toISOString(),
    reasonCode: 'withdrawn',
  })
  await request(client, 'snapshots', { policyId: result.id }, 403)
  const closed = await request(owner, route)
  assert.equal((await send(canonical({ ...closed.payload, asOf: Date.now() }))).status, 403)
  assert.equal(verify(closed), 1)
  assert.equal(verify(closed, 'historical'), 0)
  const disabled = service(sql, origin, undefined!, undefined!, undefined!)
  const historical = await disabled.request(path + route, { headers: { cookie: owner } })
  assert.deepEqual(await historical.json(), closed)
  await assert.rejects(authenticate(closed, [profile], { space, project }, false))
  assert.equal((await request(owner, 'trust')).available, false)
})
