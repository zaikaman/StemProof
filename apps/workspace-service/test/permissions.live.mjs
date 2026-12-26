import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, mkdir, writeFile, access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { workspace } from '../src/workspace.ts'
import { checkNetwork, rpcServer } from '../../../packages/stellar/src/network.ts'
import { lookup, paymentSummary } from '../../../packages/stellar/src/lookup.ts'
import { testnetBalance, fundTestnetAccount } from '../../../packages/stellar/src/wallet.ts'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { chromium, expect } from '@playwright/test'
import { Keypair } from '@stellar/stellar-sdk'
import { ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'
import { catalog } from '../src/catalog.ts'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'
import * as wasm from '../../../generated/stemproof.js'

const resume = process.argv[2] === '--resume'
const live = resume || process.argv[2] === '--pay-testnet'
const out = resolve('.local', ARRANGEMENT.epoch, 'permission')
const stop = new AbortController()
if (live) {
  await checkNetwork(rpcServer(ARRANGEMENT), ARRANGEMENT)
  await mkdir(out, { recursive: true })
  if (!resume)
    assert(
      !(await access(resolve(out, 'started')).then(
        () => true,
        () => false,
      )),
      'Reconcile the existing order before another checkout',
    )
}
const pg = await startDisposablePostgres()
const storage = await createTempStorage()
let browser, server, page, payerContext
try {
  await pg.applySchemas()
  browser = await chromium.launch()
  const marker = resume ? JSON.parse(await readFile(resolve(out, 'started'))) : null
  let app
  server = serve({
    fetch: (req) => (app ? app.fetch(req) : new Response(null, { status: 503 })),
    hostname: '127.0.0.1',
    port: resume ? Number(new URL(marker.origin).port) : 0,
  })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  app = live ? await workspace(pg.sql, storage, origin, stop.signal) : catalog(pg.sql, storage, origin)
  const studio = catalog(pg.sql, storage, origin, ARRANGEMENT)
  if (!live)
    app.all('/api/v3/*', (c) =>
      studio.fetch(new Request(c.req.url.replace('/api/v3/', '/api/v2/'), c.req.raw)),
    )
  app.use('*', serveStatic({ root: './apps/studio/dist' }))

  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const buyerPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const buyer = Keypair.fromRawEd25519Seed(
    Buffer.from(await crypto.subtle.exportKey('pkcs8', buyerPair.privateKey)).subarray(-32),
  )
  const secret = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const signer = Keypair.fromRawEd25519Seed(Buffer.from(secret.slice(-32)))
  const wav = await readFile('fixtures/audio/golden-chords.wav')
  if (live && !resume) {
    for (const wallet of [buyer, signer]) {
      const address = wallet.publicKey()
      console.log('Testnet wallet', address)
      await fundTestnetAccount(address)
      assert(BigInt((await testnetBalance(address)) ?? 0) > 110000000n)
    }
  }
  const hex = (bytes) => Buffer.from(bytes).toString('hex')
  const agreement = 'Authorized for the named campaign and private source handoff.'
  const { networkId, checkout, nativeSac } = ARRANGEMENT
  const grant = {
    networkId,
    checkout,
    nativeSac,
    musician: hex(signer.rawPublicKey()),
    payee: signer.publicKey(),
    source: JSON.parse(wasm.importRecording(wav)).digest,
    minPrice: '35000000',
    validFrom: String(Math.floor(Date.now() / 1000) - 60),
    validUntil: String(Math.floor(Date.now() / 1000) + 86400),
    useCode: 1,
    allowedFlags: 63,
    agreementDigest: hex(wasm.agreementDigest(agreement)),
  }
  const digest = hex(wasm.licenseGrantDigest(Buffer.from(JSON.stringify(grant))))
  const grantSignature = hex(signer.signMessage(Buffer.from('StemProof: publish stem\n' + digest)))
  const metadata = resume
    ? JSON.parse(await readFile(resolve(out, 'listing.json')))
    : { title: 'Golden Chords', artistName: 'Test pianist', grant, grantSignature, agreement }
  const form = new FormData()
  form.set('metadata', JSON.stringify(metadata))
  form.set('audio', new Blob([wav], { type: 'audio/wav' }), 'keys.wav')
  const response = await studio.request('/api/v2/stems', { method: 'POST', body: form })
  assert.equal(response.status, 201, await response.text())
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function open(musician) {
    const opts = { viewport: { width: 1440, height: 920 } }
    const ctx =
      live && !musician
        ? await chromium.launchPersistentContext(resolve(out, 'browser'), opts)
        : await browser.newContext(opts)
    if (live && !musician) payerContext = ctx
    if (!live)
      await ctx.route('**/*', (route) =>
        route
          .request()
          .url()
          .startsWith(origin + '/')
          ? route.continue()
          : route.abort(),
      )
    page = await ctx.newPage()
    page.setDefaultTimeout(live ? 60000 : 6500)
    page.on('pageerror', (e) => console.log(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url().split('?')[0])
    })
    if (resume) {
      // Each rehearsal starts a new disposable service. Drop only its obsolete revision pointer.
      await page.goto(origin + '/#home')
      await page.evaluate((owner) => localStorage.removeItem('stemproof-account-' + owner), marker.buyer)
    }
    await page.goto(origin + '/#studio')
    if (!resume && (musician || live)) await provisionWallet(page, musician ? pair : buyerPair)
    await button('Testnet wallet').or(button('Disconnect')).first().waitFor()
    if (await button('Testnet wallet').isVisible()) await button('Testnet wallet').click()
    await button('Disconnect').waitFor()
    return page
  }
  async function provisionWallet(target, pair) {
    await target.evaluate(
      async ({ pkcs8, raw }) => {
        const privateKey = await crypto.subtle.importKey('pkcs8', new Uint8Array(pkcs8), 'Ed25519', false, [
          'sign',
        ])
        await new Promise((resolve, reject) => {
          const request = indexedDB.open('stemproof.sessionWallet', 1)
          request.onupgradeneeded = () => request.result.createObjectStore('keys')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const transaction = db.transaction('keys', 'readwrite')
            transaction.objectStore('keys').put({ privateKey, rawPublicKey: new Uint8Array(raw) }, 'primary')
            transaction.onabort = () => reject(transaction.error)
            transaction.oncomplete = () => {
              db.close()
              resolve()
            }
          }
        })
      },
      {
        pkcs8: [...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))],
        raw: [...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))],
      },
    )
  }
  const musicianPage = resume ? null : await open(true)
  if (musicianPage) {
    await musicianPage.goto(origin + '/#dashboard')
    await button('Enable encrypted offers').click()
    await button('Encrypted offers enabled').waitFor()
  }
  const producer = await open(false)
  if (!resume) {
    await button('Browse recordings').click()
    const dialog = page.getByRole('dialog')
    for (const title of live ? ['drums', 'bass', 'Test pianist'] : ['Test pianist']) {
      const row = dialog.locator('.ar-record').filter({ has: page.getByText(title, { exact: true }) })
      const selected =
        title === 'Test pianist' ? dialog.locator('.ar-record').filter({ hasText: title }) : row
      await selected.getByRole('button', { name: 'Add to mix' }).click()
      await expect(selected).toContainText('In mix')
    }
    await button('Back to mix').click()
    await button(live ? 'Review licenses · 7.5 XLM' : 'Review licenses · 3.5 XLM').click()
    await page.getByLabel('Client', { exact: true }).fill('Northstar')
    await page.getByLabel('Campaign', { exact: true }).fill('Summer Launch')
    await page.locator('summary').getByText('Request permission', { exact: true }).click()
    await page.getByLabel('Recut shorter editions').check()
    await page.getByLabel('Offered price in XLM').fill('6')
    async function inspect(name) {
      for (const mode of ['dark', 'light']) {
        await page
          .locator('html')
          .evaluate((root, dark) => root.classList.toggle('dark', dark), mode === 'dark')
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => {})),
          ),
        )
        for (const width of [1440, 768, 390, 320]) {
          await page.setViewportSize({ width, height: 920 })
          await page.getByLabel('Offered price in XLM').scrollIntoViewIfNeeded()
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            name + mode + width,
          )
          await page.screenshot({ path: '.local/ui-review/' + name + mode + width + '.png' })
        }
      }
    }
    if (!live) await inspect('request')
    await button('Send request').click()
    await page.getByText(/Request sent/).waitFor()
    page = musicianPage
    await page.reload()
    const inbox = page.waitForRequest((r) => r.url() === origin + '/api/v3/permissions' && r.method() === 'POST')
    await button('Open private requests').click()
    assert.deepEqual(JSON.parse((await inbox).postDataJSON().payload), { kind: 'license_inbox', offset: 0 })
    await page.locator('summary').filter({ hasText: /Golden Chords.*pending/i }).click()
    await expect(page.getByLabel('Recut shorter editions')).toBeChecked()
    await page.getByLabel('Offered price in XLM').fill('7')
    if (!live) await inspect('reply')
    await button('Sign counteroffer').click()
    await page.locator('summary').filter({ hasText: /Golden Chords.*countered/i }).waitFor()
    page = producer
    await button('Check replies').click()
    await page.locator('summary').filter({ hasText: /Golden Chords.*countered/i }).click()
    await button('Accept counteroffer').click()
    await expect(page.locator('.license-sum strong')).toHaveText(live ? '11 XLM' : '7 XLM')
    await page.getByLabel(/I confirm the campaign/).check()
    const pay = button(live ? 'License mix for 11 Testnet XLM' : 'License mix for 7 Testnet XLM')
    await expect(pay).toBeEnabled()
    if (live) {
      await writeFile(resolve(out, 'listing.json'), JSON.stringify(metadata), { flag: 'wx' })
      await writeFile(
        resolve(out, 'started'),
        JSON.stringify({ buyer: buyer.publicKey(), musician: signer.publicKey(), origin }),
        { flag: 'wx', flush: true },
      )
      await pay.click()
    }
  }
  if (live) {
    const payer = marker?.buyer ?? buyer.publicKey()
    await page.waitForFunction(
      async () => {
        const db = await new Promise((ok, fail) => {
          const r = indexedDB.open('stemproof-arrangement')
          r.onsuccess = () => ok(r.result)
          r.onerror = () => fail(r.error)
        })
        const rows = await new Promise((ok, fail) => {
          const r = db.transaction('orders').objectStore('orders').getAll()
          r.onsuccess = () => ok(r.result)
          r.onerror = () => fail(r.error)
        })
        db.close()
        return rows.length
      },
      null,
      { timeout: 90000 },
    )
    const saved = await page.evaluate(async () => {
      const db = await new Promise((ok, fail) => {
        const r = indexedDB.open('stemproof-arrangement')
        r.onsuccess = () => ok(r.result)
        r.onerror = () => fail(r.error)
      })
      const [row] = await new Promise((ok, fail) => {
        const r = db.transaction('orders').objectStore('orders').getAll()
        r.onsuccess = () => ok(r.result)
        r.onerror = () => fail(r.error)
      })
      db.close()
      return (
        row && {
          txHash: row.txHash,
          digest: row.digest,
          order: row.order,
          brief: row.brief,
          recipe: [...row.recipe],
          ids: row.ids,
        }
      )
    })
    assert.equal(saved.order.purchase.payer, payer)
    console.log('Recorded transaction', saved.txHash)
    await writeFile(resolve(out, 'order.json'), JSON.stringify(saved))
    if (resume) {
      const catalog = await (await app.request('/api/v3/stems?checkout=1')).json()
      const ids = saved.order.purchase.items.map((item) => {
        const row = catalog.find(
          (r) =>
            r.grantSignature === (item.allowedFlags & 1024 ? metadata.grantSignature : item.grantSignature),
        )
        assert(row && row.grant.source === item.source && row.grant.payee === item.payee)
        return row.id
      })
      const response = await app.request('/api/v3/orders', {
        method: 'POST',
        body: JSON.stringify({ purchase: saved.order.purchase, txHash: saved.txHash, stemIds: ids }),
      })
      assert.equal(response.status, 200, await response.text())
      await page.evaluate(
        async ({ ids, txHash }) => {
          const db = await new Promise((ok, fail) => {
            const r = indexedDB.open('stemproof-arrangement')
            r.onsuccess = () => ok(r.result)
            r.onerror = () => fail(r.error)
          })
          await new Promise((ok, fail) => {
            const tx = db.transaction('orders', 'readwrite'),
              store = tx.objectStore('orders'),
              r = store.get(txHash)
            r.onsuccess = () => store.put({ ...r.result, ids })
            tx.oncomplete = ok
            tx.onabort = () => fail(tx.error)
          })
          db.close()
        },
        { ids, txHash: saved.txHash },
      )
      const copy = button('Copy to account')
      if (await copy.isVisible()) await copy.click()
      await page.goto(origin + '/#studio?orders=' + saved.txHash)
      const resumeButton = button('Resume delivery').first()
      await resumeButton.or(button('Replace account copy')).or(copy).first().waitFor({ timeout: 15000 })
      if (await copy.isVisible()) await copy.click()
      if (await button('Replace account copy').isVisible()) await button('Replace account copy').click()
      await resumeButton.click({ timeout: 15000 })
    }
    const panel = page.getByRole('region', { name: 'Studio licensing' })
    const verified = panel.getByText(/Verified offline at ledger/)
    let recorded = false
    for (let i = 0; i < 110; i++) {
      await verified.or(panel.getByRole('alert')).first().waitFor({ timeout: 90000 })
      const [order] = await pg.sql`select * from license_orders where payer_wallet=${payer}`
      if (order && !recorded) {
        console.log('Sale', order.tx_hash, order.ledger, order.item_payouts)
        const attempt = await lookup(saved.order, order.tx_hash, saved.digest)
        console.log('RPC payouts', paymentSummary(saved.order, attempt, saved.digest))
        await writeFile(resolve(out, 'attempt.json'), JSON.stringify(attempt))
        await writeFile(resolve(out, 'sale.json'), JSON.stringify(order))
        recorded = true
      }
      if (await verified.isVisible()) break
      const error = await panel.getByRole('alert').first().innerText()
      console.log(error)
      if (!/Waiting for confirmation|evidence is being prepared|unavailable|failed to fetch/i.test(error))
        throw Error(error)
      await wait(9000)
      await button('Resume delivery').click()
    }
    await expect(verified).toBeVisible()
    for (const name of ['master.wav', 'master.stpf', 'brief.json', 'policy.json', 'validators.toml']) {
      const download = page.waitForEvent('download')
      await panel.locator('.ar-files button').filter({ hasText: name }).click()
      await (await download).saveAs(resolve(out, name))
    }
    const [sale] = await pg.sql`select * from license_orders where payer_wallet=${payer}`
    assert.equal(sale.total_stroops, '110000000')
    assert.equal(sale.item_payouts.length, 3)
    assert.equal(sale.item_payouts[2].payee, metadata.grant.payee)
    const [job] = await pg.sql`select bundle from receipt_jobs where hash=${sale.tx_hash}`
    await writeFile(resolve(out, 'proof.json'), job.bundle)
    const args = [
      'verify',
      'master.wav',
      '--backup',
      'master.stpf',
      '--brief',
      'brief.json',
      '--policy',
      'policy.json',
      '--validators',
      'validators.toml',
      '--json',
    ]
    const report = JSON.parse(
      execFileSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'), args, {
        cwd: out,
        encoding: 'utf8',
      }),
    )
    assert.equal(report.overall, 'pass')
    assert.equal(report.context.txHash, sale.tx_hash)
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report))
    console.log('Verified Testnet private checkout', sale.tx_hash, report.context.ledger)
  } else {
    await page.getByLabel('Campaign', { exact: true }).fill('Winter')
    await expect(page.locator('.license-sum strong')).toHaveText('3.5 XLM')
    console.log('Private counteroffer and campaign isolation passed')
  }
} catch (e) {
  console.log((await page?.locator('body').innerText())?.slice(-1100))
  throw e
} finally {
  await payerContext?.close()
  stop.abort()
  await browser?.close()
  server?.close()
  await pg.stop()
  await storage.cleanup()
}
