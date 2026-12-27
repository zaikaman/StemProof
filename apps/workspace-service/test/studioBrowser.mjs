import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { chromium } from '@playwright/test'
import { CATALOG as ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'
import { catalog, seedDefaultStems, seedArrangementStems } from '../src/catalog.ts'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'

const pg = await startDisposablePostgres()
const storage = await createTempStorage()
let browser, server
try {
  browser = await chromium.launch()
  await seedDefaultStems(pg.sql, storage)
  await seedArrangementStems(pg.sql, storage)
  let app
  server = serve({ fetch: (req, info) => app.fetch(req, info), hostname: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  app = catalog(pg.sql, storage, origin)
  const studio = catalog(pg.sql, storage, origin, ARRANGEMENT)
  app.all('/api/v3/*', c => studio.fetch(new Request(c.req.url.replace('/api/v3/', '/api/v2/'), c.req.raw)))
  app.use('*', serveStatic({ root: './apps/studio/dist' }))
  // Two empty profiles provisioned with the same disposable test identity.
  // Only the in-memory test key is shared. Each profile stores a non-exportable key.
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  async function provisionWallet(target) {
    await target.evaluate(async ({ pkcs8, raw }) => {
      const privateKey = await crypto.subtle.importKey('pkcs8', new Uint8Array(pkcs8), 'Ed25519', false, ['sign'])
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('stemproof.sessionWallet', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('keys')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const transaction = db.transaction('keys', 'readwrite')
          transaction.objectStore('keys').put({ privateKey, rawPublicKey: new Uint8Array(raw) }, 'primary')
          transaction.onabort = () => reject(transaction.error)
          transaction.oncomplete = () => { db.close(); resolve() }
        }
      })
    }, {
      pkcs8: [...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))],
      raw: [...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))],
    })
  }
  const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1440, height: 920 } })
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.error(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const panel = page.getByRole('dialog', { name: 'Copy local work to this wallet?' })
  try {
    await page.goto(origin + '/#studio')
    await provisionWallet(page)
    await page.getByLabel('Add WAV files').setInputFiles('fixtures/audio/bass.wav')
    await page.getByLabel('Gain').first().press('ArrowLeft')
    await button('Mix projects').click()
    await page.getByLabel('Project name').fill('Private campaign mix')
    await button('New mix').click()
    await page.getByRole('heading', { name: 'Start a mix' }).waitFor()
    await page.locator('.arrange input[type=file]').first().setInputFiles('fixtures/audio/drums.wav')
    await page.locator('.arrange').getByRole('region').first().waitFor()
    await page.goto(origin + '/#projects')
    await page.locator('.mix-entry').nth(1).waitFor()
    await button('Testnet wallet').click()
    await panel.waitFor()
    assert.equal(await page.locator('input[type=password]').count(), 0)
    assert.equal((await pg.sql`select id from studio_objects`).length, 0)
    for (const mode of ['dark', 'light']) {
      await page.setViewportSize({ width: 1440, height: 920 })
      await page.emulateMedia({ colorScheme: mode })
      await page.locator('html').evaluate((root, dark) => root.classList.toggle('dark', dark), mode === 'dark')
      for (const width of [1440, 390, 320, 768]) {
        await page.setViewportSize({ width, height: 920 })
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await panel.screenshot({ path: '.local/sync-check/panel-' + mode + width + '.png' })
      }
    }
    await button('Copy to account').press('Enter')
    await page.getByText('Saved to account', { exact: true }).waitFor()
    await page.locator('.mix-entry').nth(1).waitFor()
    const [state] = await pg.sql`select envelope from studio_workspaces`
    assert.ok(!state.envelope.includes('drums.wav') && !state.envelope.includes('Private campaign mix'))
    assert.ok((await pg.sql`select id from studio_objects where ready and discard_after is null`).length)
    await page.setViewportSize({ width: 1440, height: 920 })
    await page.goto(origin + '/#marketplace')
    await pg.sql`update studio_sessions set expires_at=now()`
    await page.locator('.mp-favorite').first().click()
    await page.locator('.mp-favorite[aria-pressed=true]').first().waitFor()
    await page.getByText(/^Collections \(/).first().click()
    await page.getByLabel('New collection name', { exact: true }).fill('Summer shortlist')
    await button('Create collection').click()
    await page.getByLabel('Delete collection Summer shortlist').waitFor()
    await button('Toggle color theme').click()
    await page.getByText('Saved to account', { exact: true }).waitFor()
    await page.goto(origin + '/#projects')
    const originalLink=await page.locator('.mix-entry').filter({hasText:'Private campaign mix'}).first().getAttribute('href')
    await button('Archive Private campaign mix').click()
    await page.getByText(/Archived on this device/).waitFor()
    await page.getByText('Saved to account',{exact:true}).waitFor()
    await button('Disconnect').click()
    await button('Testnet wallet').waitFor()
    const remote = await browser.newContext()
    await remote.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
    const device = await remote.newPage()
    device.setDefaultTimeout(12000)
    await device.goto(origin + '/#projects')
    await provisionWallet(device)
    await device.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await device.getByText('Saved to account', { exact: true }).waitFor()
    await device.getByRole('button', { name: /^Archived \(/ }).click()
    await device.getByRole('button', { name: 'Restore Private campaign mix' }).click()
    await device.getByText(/Restored on this device/).waitFor()
    await device.getByText('Saved to account', { exact: true }).waitFor()
    await device.getByRole('button', { name: /^Active \(/ }).click()
    assert.equal(await device.locator('.mix-entry').filter({ hasText: 'Private campaign mix' }).first().getAttribute('href'), originalLink)
    await device.getByRole('button', { name: 'Disconnect' }).click()
    await device.getByRole('button', { name: 'Testnet wallet', exact: true }).waitFor()
    await remote.close()
    // Drop only the disposable profile's account pointer to force a fresh download.
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('stemproof-account-')) localStorage.removeItem(k)
    })
    const [stored] = await pg.sql`select id from studio_objects where ready and discard_after is null limit 1`
    const path = join(storage.dir, 'studio', stored.id + '.stpf')
    const intact = await readFile(path)
    const damaged = Buffer.from(intact)
    damaged[0] ^= 1
    await writeFile(path, damaged)
    await button('Testnet wallet').click()
    await page.getByText(/Recording or purchase backup failed/).waitFor()
    await writeFile(path, intact)
    await button('Retry').click()
    await page.getByText('Saved to account', { exact: true }).waitFor()
    assert.ok(await page.locator('html.dark').count())
    await page.goto(origin + '/#marketplace')
    await page.getByText(/^Collections \(1\)/).first().click()
    await page.getByLabel('Delete collection Summer shortlist').waitFor()
    await page.getByText(/^Favorites \(1\)/).first().click()
    await page.locator('.mp-favorite[aria-pressed=true]').first().waitFor()
    await page.goto(origin + '/#projects')
    assert.equal(await page.locator('.mix-entry').filter({hasText:'Private campaign mix'}).first().getAttribute('href'),originalLink)
    await page.locator('.mix-entry').filter({ hasNotText: 'Private campaign mix' }).first().click()
    await page.locator('.arrange').getByRole('region').first().waitFor()
    await context.setOffline(true)
    await button('Render draft').click()
    await page.getByText('Download draft WAV').first().waitFor()
    await page.locator('.arrange').getByLabel('Mute').first().check()
    await page.getByText(/Offline. Changes saved on this device/).waitFor()
    const [before] = await pg.sql`select revision from studio_workspaces`
    await context.setOffline(false)
    await page.getByText('Saved to account', { exact: true }).waitFor()
    const [after] = await pg.sql`select revision from studio_workspaces`
    assert.ok(after.revision > before.revision)
    await page.locator('.arrange').getByLabel('Mute').first().uncheck()
    await button('Disconnect').click()
    await button('Testnet wallet').waitFor()
    const [logout] = await pg.sql`select revision from studio_workspaces`
    assert.ok(logout.revision > after.revision)
    await page.goto(origin + '/#projects')
    await button('Testnet wallet').click()
    await page.getByText('Saved to account', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Saved to account', { exact: true }).waitFor()
    assert.equal(await page.locator('input[type=password]').count(), 0)
    const second = await browser.newContext()
    await second.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
    const other = await second.newPage()
    other.setDefaultTimeout(12000)
    await other.goto(origin + '/#projects')
    await other.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await other.getByText('Saved to account', { exact: true }).waitFor()
    assert.equal(await other.locator('.mix-entry').count(), 0)
    assert.equal((await pg.sql`select wallet from studio_workspaces`).length, 2)
    await other.getByRole('button', { name: 'Disconnect' }).click()
    await other.goto(origin + '/#studio')
    await other.locator('.arrange input[type=file]').first().setInputFiles('fixtures/audio/bass.wav')
    await other.locator('.arrange').getByRole('region').first().waitFor()
    await other.goto(origin + '/#projects')
    await other.locator('.mix-entry').first().waitFor()
    await other.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await other.getByRole('button', { name: 'Keep local' }).waitFor()
    await other.keyboard.press('Escape')
    await other.getByText('Saved to account', { exact: true }).waitFor()
    assert.equal(await other.locator('.mix-entry').count(), 0)
    await other.reload()
    await other.getByText('Saved to account', { exact: true }).waitFor()
    assert.equal(await other.getByRole('dialog').count(), 0)
    await other.getByRole('button', { name: 'Disconnect' }).click()
    await other.locator('.mix-entry').first().waitFor()
    await second.close()
    console.log('Automatic restore, two wallets, immediate disconnect, session renewal, offline render and reconnect passed.')
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0, 1150))
    throw error
  }
} finally {
  await browser?.close()
  server?.close()
  await storage.cleanup()
  await pg.stop()
}
