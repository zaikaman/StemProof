import { transferFixture, attachWallet } from './transfer.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { digest, secret } from '../src/auth.ts'
import { migrate, service } from '../src/service.ts'
import { identify, seal } from '../../studio/src/sealed.ts'
import { chromium, expect } from '@playwright/test'
import { paidStudio } from '../../../tests/e2e/studio-fixture.ts'
import { build } from 'vite'
import { resolve } from 'node:path'

test('delivery scope, revision feedback and in-flight revocation', async (t) => {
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
  const messages: string[] = []
  const mail = async (_: string, text: string) => {
    messages.push(text)
  }
  let beforeRead = async () => {}
  const api = service(
    sql,
    origin,
    undefined!,
    {
      put: (id, data) => writeFile(join(dir, id), data),
      get: async (id) => {
        await beforeRead()
        return readFile(join(dir, id))
      },
      remove: (id) => rm(join(dir, id)),
    },
    mail,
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
    player = await user(),
    stranger = await user()
  await sql`insert into spaces values(${space},'Session',${owner.id})`
  await sql`insert into members values(${space},${owner.id},'owner',null)`
  await sql`insert into campaigns values(${project},${space},'Release')`
  const base = 'v1/spaces/' + space + '/'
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
  for (const u of [player, stranger])
    await sql`insert into members values(${space},${u.id},'reviewer',${project})`
  const {record: transfer, wallet} = await transferFixture(origin, player.id)
  const publicKey = transfer.key
  assert.equal((await call(player, 'v1/transfer-vault', transfer)).status, 200)
  assert.equal((await call(player, 'v1/transfer-vault', transfer)).status, 409)
  assert.deepEqual(await (await call(stranger, 'v1/transfer-vault')).json(), {vault:null})
  assert.equal((await call(stranger, 'v1/transfer-vault', undefined, player.id)).status, 412)
  assert.ok(!JSON.stringify(await (await call(owner, base+'overview')).json()).includes(transfer.encrypted))
  const data = await seal(
    new Uint8Array(await readFile('fixtures/masters/a.wav')),
    publicKey,
    await identify(publicKey),
  )
  const hash = createHash('sha256').update(data).digest('hex')
  const edition = digest(secret()),
    id = randomUUID()
  const params = new URLSearchParams({
    id,
    project,
    recipient: player.id,
    key: digest(publicKey),
    kind: 'private',
    digest: hash,
    edition,
    hours: '24',
  })
  const share = base + 'share?' + params
  assert.equal((await call(owner, share.replace('hours=24', 'hours=169'), data)).status, 400)
  assert.equal((await call(owner, share, data)).status, 200)
  assert.equal((await call(owner, share.replace(edition, digest(secret())), data)).status, 403)
  const url = base + 'download?id=' + id
  const read = url + '&edition=' + edition
  assert.equal((await call(stranger, read)).status, 403)
  assert.equal((await call(player, url)).status, 403)
  assert.equal((await call(player, read.replace(edition, digest(secret())))).status, 403)
  assert.equal((await call(player, read.replace(id, randomUUID()))).status, 403)
  assert.deepEqual(Buffer.from(await (await call(player, read)).arrayBuffer()), Buffer.from(data))
  const feedback = { id, edition, request: 'shorter' }
  assert.equal((await call(stranger, base + 'feedback', feedback)).status, 403)
  assert.equal(
    (await call(player, base + 'feedback', { ...feedback, edition: digest(secret()) })).status,
    403,
  )
  assert.equal((await call(player, base + 'feedback', feedback)).status, 200)
  assert.equal((await call(player, base + 'feedback', feedback)).status, 200)
  const { notices } = await (await call(owner, base + 'overview')).json() as { notices: { id: string; kind: string; project: string; edition: string; opened: string | null }[] }
  assert.equal(notices.length, 1)
  assert.equal(notices[0]!.kind, 'revision')
  assert.equal(notices[0]!.project, project)
  assert.equal(notices[0]!.edition, edition)
  assert.equal(notices[0]!.opened, null)
  assert.equal((await call(owner, base + 'opened', { id: notices[0]!.id })).status, 200)
  const [record] = await sql`select * from delivery_access where parcel=${id}`
  assert.deepEqual(Object.keys(record!).sort(), ['actor', 'at', 'outcome', 'parcel'])
  await sql`update parcels set expires=now() where id=${id}`
  assert.equal((await call(player, read)).status, 403)
  await sql`update parcels set expires=now()+interval '1 hour' where id=${id}`
  beforeRead = async () => {
    assert.equal((await call(owner, base + 'revoke', { id })).status, 200)
  }
  assert.equal((await call(player, read)).status, 403)
  assert.equal((await call(player, base + 'feedback', feedback)).status, 403)
  const history = (await (await call(owner, base + 'overview')).json()) as any
  assert.equal(history.deliveries[0].revoked, true)
  assert.equal(history.deliveries[0].requests[0].request, 'shorter')
  beforeRead = async () => {}
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const site = join(dir, 'site')
  await build({ root: resolve('apps/verifier'), logLevel: 'error', build: { outDir: site } })
  async function profile(user: typeof owner) {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    await page
      .context()
      .addCookies([
        { name: '__Host-sp-session', value: user.cookie.split('=')[1]!, url: origin, secure: true },
      ])
    await page.route('**/*', async (route) => {
      const r = route.request(),
        url = new URL(r.url())
      if (url.origin !== origin) return route.abort()
      if (!url.pathname.startsWith('/api/'))
        return route.fulfill({
          path: join(site, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)),
        })
      const response = await api.request(
        new Request(url, { method: r.method(), headers: await r.allHeaders(), body: r.postDataBuffer() }),
      )
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      })
    })
    return page
  }
  const producer = await profile(owner),
    client = await profile(player)
  await attachWallet(client, wallet, origin, project)
  async function connectRecipient() {
    await form.getByRole('button', {name:'Connect wallet'}).click()
    await client.getByRole('dialog').locator('.sp-modal-row').filter({hasText:'Varial'}).getByRole('button',{name:'Connect',exact:true}).click()
    await expect(form.locator('input[type=password], input[type=file]')).toHaveCount(0)
  }
  await paidStudio(producer, origin + '/#workspace')
  const brief = 'fixtures/briefs/a.json'
  await producer.getByLabel('Client brief JSON').setInputFiles(brief)
  await expect(producer.getByLabel('Signed private WAV')).toBeEnabled()
  await producer.getByLabel('Signed private WAV').setInputFiles('fixtures/masters/a.wav')
  await expect(producer.getByRole('button', { name: 'Download private WAV' })).toBeEnabled()
  await producer.getByRole('button', { name: 'Share private WAV' }).click()
  const dialog = producer.getByRole('dialog')
  await dialog.getByLabel('Project', { exact: true }).selectOption(project)
  await dialog.locator('[name=person]').selectOption(player.id)
  await dialog.locator('[name=recipientId]').fill(JSON.parse(await readFile(brief, 'utf8')).recipientId)
  await expect(dialog.locator('[name=fingerprint]')).toHaveValue(await identify(publicKey))
  await dialog.locator('[name=fingerprint]').check()
  await dialog.getByRole('button', { name: 'Encrypt and share' }).click()
  await dialog.getByText(/Shared with/).waitFor()
  await client.goto(origin + '/#team')
  const form = client.locator('form').filter({ hasText: 'Open protected delivery' })
  await connectRecipient()
  await form.getByRole('button', { name: 'Open protected delivery' }).click()
  await client.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
  await client.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
  await client.getByTestId('brief').setInputFiles(brief)
  const approve = client.getByLabel(/I approve this brief/)
  await approve.check()
  if (process.env.STEMPROOF_DELIVERY_SCREENSHOTS) await client.screenshot({ path: '.local/delivery.png' })
  await client.setViewportSize({ width: 375, height: 820 })
  if (process.env.STEMPROOF_DELIVERY_SCREENSHOTS) await client.screenshot({ path: '.local/mobile.png' })
  assert.ok(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const button = client.getByRole('button', { name: 'Download private WAV' })
  const event = client.waitForEvent('download')
  await button.click()
  const downloaded = await readFile(await (await event).path())
  assert.ok(downloaded.equals(await readFile('fixtures/masters/a.wav')))
  const kitEvent = client.waitForEvent('download')
  await client.getByRole('button', { name: 'Save review kit' }).click()
  const kit = await readFile(await (await kitEvent).path())
  const offline = await browser.newPage({ offline: true, serviceWorkers: 'block' })
  await offline.goto(new URL('../../../dist/verifier.html#verify', import.meta.url).href)
  await offline
    .getByLabel('Review kit')
    .setInputFiles({ name: 'review.spteam', mimeType: 'application/octet-stream', buffer: kit })
  await offline.getByText('Replace review kit').waitFor()
  await offline.getByTestId('brief').setInputFiles(brief)
  await offline
    .getByTestId('wav-a')
    .setInputFiles({ name: 'delivery.wav', mimeType: 'audio/wav', buffer: downloaded })
  await expect(offline.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
  await client.getByRole('button', { name: 'Request revision' }).click()
  await client.getByText(/Requested · Six-second/).waitFor()
  await client.getByTestId('brief').setInputFiles('fixtures/briefs/b.json')
  await client.getByText(/Conflicting evidence/).waitFor()
  await expect(button).toHaveCount(0)
  await client.getByText('Matched transfers').waitFor()
  await client.getByTestId('brief').setInputFiles(brief)
  await expect(approve).not.toBeChecked()
  await producer.goto(origin + '/#team')
  await producer.getByText(/Delivery history \(/).click()
  producer.once('dialog', (dialog) => dialog.accept())
  await producer.getByRole('button', { name: 'Revoke delivery' }).click()
  await expect(producer.getByRole('button', { name: 'Revoke delivery' })).toHaveCount(0)
  await client.goto(origin + '/#team')
  await client.getByText('No active transfers.', { exact: false }).waitFor()
  const [master] =
    await sql`select edition from parcels where project=${project} and id<>${id} and kind='private'`
  for (const kind of ['listening', 'backup'] as const) {
    const input = kind === 'listening' ? 'fixtures/masters/stripped.wav' : 'fixtures/masters/a.stpf'
    const bytes = await readFile(input)
    const cipher = await seal(new Uint8Array(bytes), publicKey, await identify(publicKey))
    const parcel = randomUUID()
    const query = new URLSearchParams(params)
    query.set('id', parcel)
    query.set('edition', master!.edition)
    query.set('kind', kind)
    query.set('digest', createHash('sha256').update(cipher).digest('hex'))
    assert.equal((await call(owner, base + 'share?' + query, cipher)).status, 200)
    await client.goto(origin + '/#team')
    await client.reload()
    await connectRecipient()
    await form.getByRole('button', { name: 'Open protected delivery' }).click()
    if (kind === 'listening') {
      await client.getByText(/Missing evidence\. This listening/).waitFor()
      await expect(client.getByTestId('pdf-a')).toHaveCount(0)
      await client.getByLabel('Add the matching evidence backup').setInputFiles('fixtures/masters/a.stpf')
    } else {
      await expect(client.getByRole('button', { name: 'Download backup' })).toHaveCount(0)
      await client
        .getByLabel('Choose the matching listening WAV')
        .setInputFiles('fixtures/masters/stripped.wav')
    }
    await client.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
    await client.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
    await client.getByTestId('brief').setInputFiles(brief)
    await approve.check()
    const saved = client.waitForEvent('download')
    await client
      .getByRole('button', { name: kind === 'listening' ? 'Download listening WAV' : 'Download backup' })
      .click()
    assert.ok((await readFile(await (await saved).path())).equals(bytes))
    assert.equal((await call(owner, base + 'revoke', { id: parcel })).status, 200)
  }
  await sql`delete from sessions where principal=${player.id}`
  assert.ok([401, 412].includes((await call(player, read)).status))
})
