import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { digest, secret } from '../src/auth.ts'
import { migrate, service } from '../src/service.ts'
import { generate, identify } from '../../studio/src/sealed.ts'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { resolve } from 'node:path'
import { Keypair } from '@stellar/stellar-sdk'
import { approvals } from '../../../tests/live/connected.ts'
import { createKeyFile, openSigningKey } from '../../studio/src/keys/crypto.ts'
import { localAuthority } from './local-authority.mjs'
import { deploymentDigest } from '../src/trust.ts'
import { TESTNET_IDENTITY as network } from '../../../packages/stellar/src/identity.ts'
import { proofBytes } from '../../../packages/ui/src/managedTrust.ts'
import { dispatch } from '../src/notifications.ts'

const automatic = process.argv[4]==='automatic'
test(automatic?'automatic project enrollment and connected checkout review':'isolated browser collaboration', async (t) => {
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
  if (automatic) await sql.unsafe(await readFile('apps/signing-service/grants.sql', 'utf8')).simple()
  const origin = 'https://localhost',
    space = randomUUID(),
    project = randomUUID()
  const messages: string[] = []
  const mail = async (_: string, text: string) => {
    messages.push(text)
  }
  const reviewer = await user(),
    issuer = Keypair.random()
  const validators = await readFile(resolve('fixtures/trust/validators.toml'), 'utf8')
  const root = { issuer: 'trial', publicKey: Buffer.from(issuer.rawPublicKey()).toString('hex') }
  const authority = {
    ...root,
    reviewer: automatic?null:reviewer.id,
    validators,
    expires: Date.now() + 3600000,
    firstLedger: network.firstLedger,
    lastLedger: network.firstLedger + 100,
    sign: async (bytes: Uint8Array):Promise<string> => {

      return Buffer.from(issuer.sign(Buffer.from(bytes))).toString('hex')
    },
  }
  if (automatic) {
    await localAuthority(t, port, password, authority)
    root.publicKey = authority.publicKey
  }
  const api = service(
    sql,
    origin,
    undefined!,
    {
      put: (id, data) => writeFile(join(dir, id), data),
      get: (id) => readFile(join(dir, id)),
      remove: (id) => rm(join(dir, id)),
    },
    mail,
    authority,
  )
  async function user() {
    const id = randomUUID(),
      token = secret(),
      email = id + '@example.test'
    await sql`insert into identities(id,subject,email) values(${id},${randomUUID()},${email})`
    await sql`insert into sessions values(${digest(token)},${id},now()+interval '1 hour')`
    return { id, email, cookie: '__Host-sp-session=' + token }
  }
  const owner = await user(),
    editor = await user()
  await sql`insert into spaces values(${space},'Session',${owner.id})`
  await sql`insert into campaigns values(${project},${space},'Release')`
  for (const [u, role] of [
    [owner, 'owner'],
    [editor, 'editor'],
    [reviewer, automatic?'client':'reviewer'],
  ] as const)
    await sql`insert into members values(${space},${u.id},${role},${role==='client'?project:null})`
  type User = typeof owner
  async function post(u: User, path: string, body: unknown) {
    const res = await api.request(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin, cookie: u.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = (await res.json()) as Record<string, any>
    assert.equal(res.status, 200, path + ' ' + result.error)
    return result
  }
  async function member(u: User) {
    const password = secret(),
      backup = join(dir, u.id + '.asc'),
      state = join(dir, u.id + '.state')
    const key = await generate(password)
    await writeFile(backup, key.privateKey)
    await post(u, 'v1/key', { key: key.publicKey })
    await writeFile(
      state,
      JSON.stringify({
        cookies: [
          {
            name: '__Host-sp-session',
            value: u.cookie.split('=')[1],
            domain: 'localhost',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      }),
    )
    return { id: u.id, password, backup, state, fingerprint: await identify(key.publicKey) }
  }
  const preparedPlayers = await Promise.all(
    ['drums', 'bass', 'keys'].map(async (part) => {
      const u = await user(),
        wallet = Keypair.random(),
        unlock = secret()
      const signingKey = join(dir, u.id + '.json')
      const [signing, memberInfo] = await Promise.all([
        createKeyFile('musician', unlock, unlock),
        member(u),
      ])
      await writeFile(signingKey, JSON.stringify(signing))
      return { part, u, wallet, unlock, signingKey, signing, memberInfo }
    }),
  )
  const players = []
  for (const p of preparedPlayers) {
    await post(owner, 'v1/spaces/' + space + '/invite', {
      email: p.u.email,
      access: 'musician',
      project,
      part: p.part,
      verified: true,
    })
    await dispatch(sql, origin, mail)
    players.push({
      ...p.memberInfo,
      part: p.part,
      token: messages.at(-1)!.split('#join/')[1]!,
      wav: resolve('fixtures/audio/' + p.part + '.wav'),
      signingKey: p.signingKey,
      unlock: p.unlock,
      payout: p.wallet.publicKey(),
      wallet: p.wallet,
      u: p.u,
      signing: p.signing,
    })
  }
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const outDir = join(dir, 'site')
  process.env.VITE_STEMPROOF_ROOTS = JSON.stringify([root])
  await build({ root: resolve('apps/verifier'), logLevel: 'error', build: { outDir } })
  let dropped = false
  const [producerMember, clientMember] = await Promise.all([member(owner), member(reviewer)])
  await approvals(
    browser,
    { origin, space, project, producer: producerMember, players },
    {
      automatic,
      client: clientMember,
      async route(page) {
        await page.route('**/*', async (route) => {
          const r = route.request(),
            url = new URL(r.url())
          if (url.origin !== origin) return route.abort()
          if (!url.pathname.startsWith('/api/'))
            return route.fulfill({
              path: join(outDir, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)),
            })
          const response = await api.request(
            new Request(url, {
              method: r.method(),
              headers: await r.allHeaders(),
              body: r.postDataBuffer(),
            }),
          )
          if (!dropped && url.pathname.endsWith('/revisions') && r.method() === 'POST' && response.ok) {
            dropped = true
            return route.abort('connectionreset')
          }
          if (!response.ok) console.log(r.method(), url.pathname, response.status)
          return route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          })
        })
      },
      async enroll() {
        const path = 'v2/spaces/' + space + '/projects/' + project + '/'
        const ids: string[] = []
        const op = () => ({ operationId: randomUUID(), expectedRevision: ids.length })
        const pass = secret()
        for (const p of [
          ...players,
          {
            part: automatic?'Editor':'editor',
            u: automatic?owner:editor,
            unlock: pass,
            signing: await createKeyFile('editor', pass, pass),
            wallet: null,
          },
        ]) {
          const c = await post(p.u, path + 'challenges', {
            ...op(),
            purpose: 'enroll',
            role: p.signing.role,
            part: p.part,
            publicKey: p.signing.publicKey,
            payout: p.wallet?.publicKey() ?? null,
            network: 'testnet',
          })
          const key = await openSigningKey(p.signing, p.unlock)
          const result = await post(p.u, path + 'bindings', {
            ...op(),
            challengeId: c.id,
            subjectProof: c.subjectProof,
            keyProof: Buffer.from(
              await crypto.subtle.sign('Ed25519', key, proofBytes('key', c.statement)),
            ).toString('hex'),
            payoutProof: p.wallet
              ? Buffer.from(p.wallet.sign(Buffer.from(proofBytes('payout', c.statement)))).toString('hex')
              : null,
          })
          ids.push(result.id)
        }
        if(!automatic)await post(reviewer, path + 'policies', {
          ...op(),
          epoch: network.epoch,
          firstLedger: authority.firstLedger,
          lastLedger: authority.lastLedger,
          bindingIds: ids,
          validatorDigest: digest(validators),
          deploymentDigest,
        })
        return Keypair.random().publicKey()
      },
    },
  )
  assert.ok(dropped)
  const [head] =
    await sql`select count(*)::int as total from project_revisions where project=${project} and revision=1`
  assert.equal(head?.total, 1)
})
