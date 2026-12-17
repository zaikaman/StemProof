import { transferFixture, attachWallet } from './transfer.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { digest, secret } from '../src/auth.ts'
import { migrate, service } from '../src/service.ts'
import { identify } from '../../studio/src/sealed.ts'
import { chromium, expect, type Page } from '@playwright/test'
import { build } from 'vite'
import { resolve } from 'node:path'
import { Keypair } from '@stellar/stellar-sdk'
import { approvals } from '../../../tests/live/connected.ts'
import { localAuthority } from './local-authority.mjs'
import { TESTNET_IDENTITY as network } from '../../../packages/stellar/src/identity.ts'
import { proofBytes } from '../../../packages/ui/src/managedTrust.ts'

const checkoutOnly = process.argv[4]==='automatic'
test(checkoutOnly?'automatic project enrollment and connected checkout review':'isolated browser collaboration', async (t) => {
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
  await sql.unsafe(await readFile('apps/signing-service/grants.sql', 'utf8')).simple()
  const origin = 'https://localhost',
    space = randomUUID(),
    project = randomUUID()
  const client = await user()
  const validators = await readFile(resolve('fixtures/trust/validators.toml'), 'utf8')
  const root = { issuer: 'trial', publicKey: '' }
  const authority = {
    ...root,
    validators,
    expires: Date.now() + 3600000,
    firstLedger: network.firstLedger,
    lastLedger: network.firstLedger + 100,
  }
  await localAuthority(t, port, password, authority)
  root.publicKey = authority.publicKey
  const api = service(
    sql,
    origin,
    {
      put: (id, data) => writeFile(join(dir, id), data),
      get: (id) => readFile(join(dir, id)),
      remove: (id) => rm(join(dir, id)),
    },
    authority,
  )
  async function user(pair = Keypair.random()) {
    const id = randomUUID(),
      token = secret(),
      wallet = pair.publicKey()
    await sql`insert into identities(id,wallet) values(${id},${wallet})`
    await sql`insert into sessions values(${digest(token)},${id},now()+interval '1 hour')`
    return { id, wallet, cookie: '__Host-sp-session=' + token }
  }
  const owner = await user(),
    editor = await user()
  await sql`insert into spaces values(${space},'Session',${owner.id})`
  await sql`insert into campaigns values(${project},${space},'Release')`
  for (const [u, role] of [
    [owner, 'owner'],
    [editor, 'editor'],
    [client, 'client'],
  ] as const)
    await sql`insert into members values(${space},${u.id},${role},${role==='client'?project:null})`
  type User = typeof owner
  async function post(u: User, path: string, body: unknown) {
    const res = await api.request(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin, cookie: u.cookie, 'X-StemProof-Account': u.id, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = (await res.json()) as Record<string, any>
    assert.equal(res.status, 200, path + ' ' + result.error)
    return result
  }
  const wallets = new Map<string,Keypair>()
  async function member(u: User, wallet = Keypair.random(), setupInBrowser = false) {
    wallets.set(u.id, wallet)
    const state = join(dir, u.id + '.state')
    let fingerprint = ''
    if (!setupInBrowser) {
      const {record} = await transferFixture(origin, u.id, wallet)
      await post(u, 'v1/transfer-vault', record)
      fingerprint = await identify(record.key)
    }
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
    return { id: u.id, state, fingerprint }
  }
  const preparedPlayers = await Promise.all(
    ['drums', 'bass', 'keys'].map(async (part) => {
      const u = await user()
      const wallet = Keypair.random()
      return { part, u, wallet, memberInfo: await member(u, wallet, true) }
    }),
  )
  const players = []
  for (const p of preparedPlayers) {
    const invitation = await post(owner, 'v1/spaces/' + space + '/invite', { link:true,
      access: 'musician',
      project,
      part: p.part,

    })
    players.push({
      ...p.memberInfo,
      part: p.part,
      token: invitation.fragment.slice(6),
      wav: resolve('fixtures/audio/' + p.part + '.wav'),
      payout: p.wallet.publicKey(),
      wallet: p.wallet,
      u: p.u,
    })
  }
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const outDir = join(dir, 'site')
  process.env.VITE_STEMPROOF_ROOTS = JSON.stringify([root])
  await build({ root: resolve('apps/verifier'), logLevel: 'error', build: { outDir } })
  let dropped = false
  const [producerMember, clientMember] = await Promise.all([member(owner), member(client)])
  async function route(page: Page) {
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
  }
  if (!checkoutOnly) {
    const rehearsal = randomUUID()
    const space = randomUUID()
    await sql`insert into spaces values(${space},'Northbound Studio',${owner.id})`
    await sql`insert into campaigns values(${rehearsal},${space},'Orbit Pilot')`
    const producer = await user()
    await sql`insert into members values(${space},${producer.id},'producer',null)`
    const sender = await browser.newPage({ viewport: {width: 390, height: 844} })
    await sender.context().addCookies([{name:'__Host-sp-session', value:producer.cookie.split('=')[1]!, url:origin, secure:true}])
    await route(sender)
    await sender.goto(origin + '/?space=' + space + '&project=' + rehearsal + '#team/people')
    const form = sender.locator('.team-invite')
    await expect(form.getByLabel('Invitation method')).toHaveValue('link')
    await form.getByLabel('Assigned part').selectOption('keys')
    await form.getByRole('button',{name:'Create shareable link'}).click()
    const link = sender.getByLabel('Shareable invitation link')
    await expect(link).toHaveValue(/#join\/[a-f0-9]{64}$/)
    const sharedURL = await link.inputValue()
    await expect(sender.getByRole('button',{name:'Copy invitation link'})).toBeVisible()
    expect(await sender.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.SP_INBOX_PREVIEW) await sender.screenshot({path:join(process.env.SP_INBOX_PREVIEW,'invite.png'),fullPage:true})
    const roster = []
    for (const part of ['drums', 'bass', 'keys', null]) {
      const recipientKey = Keypair.random()
      const recipient = await user(recipientKey)
      const role = part ? 'musician' : 'client'
      if (part === 'keys') {
        const prior = randomUUID()
        await post(recipient, 'v1/spaces', { id: prior, name: 'Other workspace' })
      }
      await form.getByLabel('Invitation method').selectOption('wallet')
      await form.getByLabel('Stellar wallet address').fill(recipient.wallet)
      await form.getByLabel('Role').selectOption(role)
      if (part) await form.getByLabel('Assigned part').selectOption(part)
      await form.getByRole('combobox', {name:'Project',exact:true}).selectOption(rehearsal)
      const sent = sender.waitForResponse(r => new URL(r.url()).pathname.endsWith('/invite'))
      await form.getByRole('button',{name:'Send invitation'}).click()
      const invite = await sent
      assert.equal(invite.status(),200)
      const narrow = part === 'bass' || !part
      const context = await browser.newContext({
        viewport: { width: narrow ? 360 : 1366, height: 900 },
        colorScheme: part === 'keys' || !part ? 'dark' : 'light',
      })
      const cookie = (u: User) => ({ name: '__Host-sp-session', value: u.cookie.split('=')[1]!, url: origin, secure: true })
      await context.addCookies([cookie(recipient)])
      const page = await context.newPage()
      await route(page)
      await page.goto(origin + (part === 'bass' ? '/#team/people' : '/#team'))
      const pending = page.getByRole('region', { name: 'Pending invitations' })
      await expect(pending).toContainText('Orbit Pilot')
      await expect(page).toHaveURL(origin + '/#team')
      if (part === 'keys') {
        await page.getByLabel('Filter inbox').selectOption('unread')
        await expect(pending).toContainText('Orbit Pilot')
      }
      await expect(pending).toContainText(part ? new RegExp(part, 'i') : 'Campaign confirmation')
      if (!narrow) await expect(page.locator('.fc-sidebar .fc-nav-badge')).toHaveText('1')
      else await expect(page.locator('.fc-mobile-trigger .fc-nav-badge')).toHaveText('1')
      if (part === 'drums') {
        const alternate = await user()
        await context.addCookies([cookie(alternate)])
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(pending).toContainText('No pending invitations')
        await post(producer, 'v1/spaces/' + space + '/invite', {
          wallet: alternate.wallet, access: 'client', project: rehearsal,
        })
        await page.getByRole('button', { name: 'Refresh', exact: true }).click()
        await expect(pending).toContainText('Campaign confirmation')
        page.once('dialog', dialog => void dialog.accept())
        await pending.getByRole('button', { name: 'Decline' }).click()
        await expect(pending.getByRole('status')).toHaveText('Invitation declined.')
        await expect(pending.getByRole('button')).toHaveCount(0)
        await expect(page.locator('.fc-sidebar .fc-nav-badge')).toHaveCount(0)
        await context.addCookies([cookie(recipient)])
        await page.reload()
      }
      const accept = pending.getByRole('button', { name: 'Accept invitation' })
      await expect(pending.getByRole('status')).toHaveCount(1)
      await accept.focus()
      await page.keyboard.press('Tab')
      await expect(pending.getByRole('button', { name: 'Decline' })).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(accept).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(await accept.evaluate(button => button.matches(':focus-visible'))).toBe(true)
      if (process.env.SP_INBOX_PREVIEW) await page.screenshot({ path: join(process.env.SP_INBOX_PREVIEW, (part ?? 'client') + '.png') })
      if (part === 'keys') {
        const { id } = await invite.json() as { id: string }
        await post(producer, 'v1/spaces/' + space + '/cancel', { id })
        await context.clearCookies()
        await attachWallet(page, recipientKey, origin, rehearsal)
        await page.goto(sharedURL)
        await page.reload()
        await expect(page.getByRole('button', { name: /Sign in|Connect Stellar wallet/ })).toHaveCount(1)
        await page.getByRole('button', { name:'Sign in with wallet' }).click()
        if (process.env.SP_INBOX_PREVIEW) {
          await expect(page.getByRole('dialog').getByRole('button',{name:/Varial/})).toBeVisible()
          await page.getByRole('dialog').screenshot({path:join(process.env.SP_INBOX_PREVIEW,'wallet-choice.png')})
        }
        await page.getByRole('dialog').getByRole('button',{name:/Varial/}).click()
        await expect(page.getByRole('dialog')).toContainText(recipient.wallet)
        if (process.env.SP_INBOX_PREVIEW) await page.getByRole('dialog').screenshot({path:join(process.env.SP_INBOX_PREVIEW,'wallet-confirm.png')})
        await page.getByRole('dialog').getByRole('button',{name:'Sign in',exact:true}).click()
        await expect(page.locator('.team-token')).toContainText('Orbit Pilot')
        await page.locator('.team-token').getByRole('button', { name: 'Accept invitation' }).click()
      } else await page.keyboard.press('Enter')
      await expect(page).toHaveURL(origin + '/?space=' + space + '&project=' + rehearsal + (part ? '#invited' : '#brief'))
      if (part) {
        await expect(page.getByText('You’ve been invited to play ' + part)).toBeVisible()
        await expect(page.locator('#signing-setup').getByRole('button', { name: 'Connect wallet' })).toBeVisible()
        await expect(page.getByLabel('Public testnet address')).toHaveCount(0)
      }
      else await expect(page.getByLabel('Campaign label')).toBeVisible()
      roster.push({ id: recipient.id, role, part })
      await context.close()
    }
    await sender.close()
    const overview = await api.request(origin + '/api/v1/spaces/' + space + '/overview', { headers: { cookie: producer.cookie } })
    const { members } = await overview.json() as { members: Record<string, unknown>[] }
    for (const entry of roster) assert.ok(members.some(m => m.project === rehearsal && m.id === entry.id && m.role === entry.role && m.part === entry.part))
  }
  await approvals(
    browser,
    { origin, space, project, producer: producerMember, players },
    {
      checkoutOnly,
      client: clientMember,
      route,
      async attachWallet(page, id) {
        await attachWallet(page, wallets.get(id)!, origin, project)
      },
      async enroll() {
        for (const player of players) {
          const [registered] = await sql`select public_key from identities where id=${player.id}`
          player.fingerprint = await identify(registered!.public_key)
        }
        const path = 'v2/spaces/' + space + '/projects/' + project + '/'
        const op = () => ({ operationId: randomUUID(), expectedRevision: players.length })
        const wallet = Keypair.random()
        const c = await post(owner, path + 'challenges', {
          ...op(),
          purpose: 'enroll',
          role: 'editor',
          part: 'Editor',
          publicKey: Buffer.from(wallet.rawPublicKey()).toString('hex'),
          payout: null,
          network: 'testnet',
        })
        await post(owner, path + 'bindings', {
          ...op(),
          challengeId: c.id,
          subjectProof: c.subjectProof,
          keyProof: Buffer.from(wallet.signMessage(Buffer.from(proofBytes('key', c.statement)))).toString('hex'),
          payoutFormat: 'sep53',
          payoutProof: null,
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
