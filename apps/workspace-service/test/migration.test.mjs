import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import postgres from 'postgres'
import { Keypair } from '@stellar/stellar-sdk'
import { migrate } from '../src/service.ts'
import { digest, secret } from '../src/auth.ts'

test('wallet cutover preserves projects, isolates credentials and tolerates restarts', async t => {
  const [port, password] = process.argv.slice(2)
  assert.match(password, /^[a-f0-9]{32}$/)
  const sql = postgres({ host: '127.0.0.1', port: Number(port), username: 'postgres',
    password, database: 'migration_test', onnotice: () => {} })
  t.after(() => sql.end())
  await sql.unsafe(await readFile(new URL('./previous-auth.sql', import.meta.url), 'utf8')).simple()
  const owner = randomUUID(), space = randomUUID(), project = randomUUID()
  const session = digest(secret()), invitation = digest(secret())
  const address = owner + '@example.test'
  await sql`insert into identities(id,subject,email) values(${owner},${randomUUID()},${address})`
  await sql`insert into spaces values(${space},'Studio',${owner})`
  await sql`insert into campaigns(id,space,title) values(${project},${space},'First mix')`
  await sql`insert into members values(${space},${owner},'owner',null)`
  await sql`insert into sessions values(${session},${owner},now()+interval '1 hour')`
  await sql`insert into invites(digest,space,email,role,expires) values(${invitation},${space},${address},'editor',now()+interval '1 day')`
  await sql`alter table identities enable row level security`
  await sql`grant select(id,subject,expires) on identities to stemproof_signer`

  // An unexpected column must abort even after the old tables have moved.
  await sql`alter table identities add column archived_subject text`
  await assert.rejects(migrate(sql), {code:'42701'})
  assert.equal((await sql`select principal from sessions where digest=${session}`)[0].principal,owner)
  await sql`alter table identities drop column archived_subject`
  await migrate(sql)
  assert.equal((await sql`select * from sessions`).length,0)
  assert.equal((await sql`select * from invites`).length,0)
  assert.equal((await sql`select principal from stemproof_archive.sessions where digest=${session}`)[0].principal,owner)
  assert.equal((await sql`select space from stemproof_archive.invites where digest=${invitation}`)[0].space,space)
  assert.equal((await sql`select i.wallet from identities i join members m on m.principal=i.id
    join campaigns c on c.space=m.space where i.id=${owner} and c.id=${project}`)[0].wallet,null)
  assert.equal((await sql`select 1 from pg_class where oid in ('sessions'::regclass,'invites'::regclass,'wallet_logins'::regclass)
    and relrowsecurity`).length,3)
  await assert.rejects(sql`insert into identities default values`,{code:'23514'})
  const wallet = Keypair.random().publicKey()
  const [user] = await sql`insert into identities(wallet) values(${wallet}) returning id`
  assert.equal((await sql`select * from members where principal=${user.id}`).length,0)
  await sql`insert into sessions values(${digest(secret())},${user.id},now()+interval '1 hour')`
  await migrate(sql)
  assert.equal((await sql`select principal from sessions`)[0].principal,user.id)
})
