import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import postgres from 'postgres'
import { Keypair } from '@stellar/stellar-sdk'
import { digest, secret } from '../src/auth.ts'
import { migrate, service } from '../src/service.ts'
import { deploymentDigest } from '../src/trust.ts'
import { proofBytes } from '../../../packages/ui/src/managedTrust.ts'
import { TESTNET_IDENTITY as network } from '../../../packages/stellar/src/identity.ts'

test('scoped enrollment, withdrawal and renewal', async (t) => {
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
  const space = randomUUID(),
    project = randomUUID(),
    origin = 'https://localhost'
  async function identity() {
    const id = randomUUID(),
      token = secret()
    await sql`insert into identities(id,subject,email) values(${id},${randomUUID()},${id + '@example.test'})`
    await sql`insert into sessions values(${digest(token)},${id},now()+interval '1 hour')`
    return { id, cookie: '__Host-sp-session=' + token }
  }
  const musician = await identity(),
    owner = await identity()
  await sql`insert into spaces values(${space},'Trial',${owner.id})`
  await sql`insert into campaigns values(${project},${space},'Trial')`
  for (const [user, role] of [
    [musician, 'musician'],
    [owner, 'owner'],
  ] as const)
    await sql`insert into members values(${space},${user.id},${role},${role === 'musician' ? project : null},${role === 'musician' ? 'drums' : null})`
  const key = Keypair.random(),
    wallet = Keypair.random(),
    issuer = Keypair.random()
  const validators = await readFile(
    new URL('../../../fixtures/trust/validators.toml', import.meta.url),
    'utf8',
  )
  const root = { issuer: 'trial', publicKey: Buffer.from(issuer.rawPublicKey()).toString('hex') }
  const authority = {
    ...root,
    validators,
    expires: Date.now() + 3600000,
    firstLedger: network.firstLedger,
    lastLedger: network.firstLedger + 100,
    sign: async (bytes: Uint8Array) => Buffer.from(issuer.sign(Buffer.from(bytes))).toString('hex'),
  }
  const api = service(sql, origin, undefined!, undefined!, undefined!, authority)
  const path = origin + '/api/v2/spaces/' + space + '/projects/' + project + '/'
  async function request(user: typeof owner, op: string, body?: object, status = 200, url = path) {
    const r = await api.request(url + op, {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: user.cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const data = (await r.json()) as Record<string, any>
    assert.equal(r.status, status, op + ' ' + JSON.stringify(data))
    return data
  }
  const op = (expectedRevision = 0) => ({ operationId: randomUUID(), expectedRevision })
  const fields = {
    purpose: 'enroll',
    role: 'musician',
    part: 'Drums',
    publicKey: Buffer.from(key.rawPublicKey()).toString('hex'),
    payout: wallet.publicKey(),
    network: 'testnet',
  }
  await request(musician, 'challenges', { ...op(), ...fields, network: 'public' }, 400)
  await request(owner, 'challenges', { ...op(), ...fields }, 403)
  const combined = await request(musician, 'challenges', { ...op(), ...fields, payout: key.publicKey() })
  // Sharing the address is allowed only with a valid SEP-53 proof by that wallet.
  const wrong = Buffer.from(wallet.signMessage(Buffer.from(proofBytes('payout', combined.statement)))).toString('hex')
  await request(musician, 'bindings', {
    ...op(), challengeId: combined.id, subjectProof: combined.subjectProof,
    keyProof: wrong, payoutProof: wrong, payoutFormat: 'sep53',
  }, 403)
  await request(musician, 'challenges', { ...op(), ...fields, payout: issuer.publicKey() }, 403)
  await request(owner, 'trust', undefined, 403, path.replace(space, randomUUID()))
  const challenge = await request(musician, 'challenges', { ...op(), ...fields })
  function proofs(c: Record<string, any>) {
    return {
      challengeId: c.id,
      subjectProof: c.subjectProof,
      keyProof: Buffer.from(key.sign(Buffer.from(proofBytes('key', c.statement)))).toString('hex'),
      payoutProof: Buffer.from(wallet.sign(Buffer.from(proofBytes('payout', c.statement)))).toString('hex'),
    }
  }
  const proof = proofs(challenge)
  const obsolete = await request(musician, 'challenges', { ...op(), ...fields })
  await sql`update trust_challenges set expires=now() where id=${obsolete.id}`
  await request(musician, 'bindings', { ...op(), ...proofs(obsolete) }, 410)
  await request(
    musician,
    'bindings',
    {
      ...op(),
      ...proof,
      payoutProof: Buffer.from(key.sign(Buffer.from(proofBytes('payout', challenge.statement)))).toString(
        'hex',
      ),
    },
    403,
  )
  await request(musician, 'bindings', { ...op(), ...proof, subjectProof: secret() }, 403)
  const body = { ...op(), ...proof, payoutFormat: 'sep53',
    payoutProof: Buffer.from(wallet.signMessage(Buffer.from(proofBytes('payout', challenge.statement)))).toString('hex') }
  const binding = await request(musician, 'bindings', body)
  assert.deepEqual(await request(musician, 'bindings', body), binding)
  await request(musician, 'bindings', { ...body, keyProof: proof.payoutProof }, 409)
  await request(musician, 'bindings', { ...op(1), ...proof }, 410)
  await request(musician, 'challenges', { ...op(1), ...fields }, 409)
  const policy = {
    ...op(1),
    epoch: network.epoch,
    firstLedger: authority.firstLedger,
    lastLedger: authority.lastLedger,
    bindingIds: [binding.id],
    validatorDigest: digest(validators),
    deploymentDigest,
  }
  await request(owner, 'policies', policy, 403)
  await request(musician, 'policies', policy, 403)
  await request(owner, 'activate', op(1), 400)
  await request(musician, 'activate', op(1), 403)
  assert.equal((await request(owner, 'trust')).revision, 1)
  const withdrawal = {
    ...op(1),
    bindingId: binding.id,
    effectiveAt: new Date().toISOString(),
    reasonCode: 'withdrawn',
  }
  await request(owner, 'revocations', withdrawal, 403)
  await request(musician, 'revocations', withdrawal)
  const fresh = Keypair.random()
  const replacement = await request(musician, 'challenges', {
    ...op(2),
    ...fields,
    purpose: 'replace',
    publicKey: Buffer.from(fresh.rawPublicKey()).toString('hex'),
  })
  await request(musician, 'bindings', { ...op(2), ...proofs(replacement) }, 403)
  const replacementBinding = await request(musician, 'bindings', {
    ...op(2),
    ...proofs(replacement),
    keyProof: Buffer.from(fresh.sign(Buffer.from(proofBytes('key', replacement.statement)))).toString('hex'),
  })
  await request(musician, 'revocations', {
    ...op(3),
    bindingId: replacementBinding.id,
    effectiveAt: new Date().toISOString(),
    reasonCode: 'replaced',
  })
  const renewal = await request(musician, 'challenges', {
    ...op(4),
    ...fields,
    purpose: 'renew',
    publicKey: Buffer.from(fresh.rawPublicKey()).toString('hex'),
  })
  await request(musician, 'bindings', {
    ...op(4),
    ...proofs(renewal),
    keyProof: Buffer.from(fresh.sign(Buffer.from(proofBytes('key', renewal.statement)))).toString('hex'),
  })
  const disabled = service(sql, origin, undefined!, undefined!, undefined!)
  const offline = await disabled.request(path + 'trust', { headers: { cookie: owner.cookie } })
  assert.equal(((await offline.json()) as { available: boolean }).available, false)
  authority.expires = Date.now() - 1
  await request(musician, 'challenges', { ...op(5), ...fields, purpose: 'replace' }, 503)
  await sql`update identities set expires=now() where id=${musician.id}`
  await request(musician, 'trust', undefined, 401)
})
