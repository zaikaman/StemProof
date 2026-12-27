import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'

test('confidential Testnet checkout receipt, scoped auditor opening and offline PDF', async ({
  page,
}, info) => {
  await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
  await page.getByText('Check a confidential payment', { exact: true }).click()
  const panel = page.locator('.conf-review')
  await panel.getByLabel('Settlement receipt').setInputFiles('fixtures/confidential/checkout.conf')
  const key = panel.getByLabel('Attach or drop')
  await expect(panel).toContainText('VIEW_KEY_MISSING')
  await expect(panel).toContainText('Redacted')
  await expect(panel).toContainText('Historical / UltraHonk (non-ZK)')
  async function pdf(status: string) {
    const download = page.waitForEvent('download')
    await panel.getByRole('button', { name: 'Download settlement PDF' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('settlement-' + status + '.pdf')
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const task = getDocument({ data: new Uint8Array(readFileSync(await file.path())) })
    const doc = await task.promise
    try {
      const content = await (await doc.getPage(1)).getTextContent()
      return content.items.map((item) => ('str' in item ? item.str : '')).join(' ')
    } finally {
      await task.destroy()
    }
  }
  const redacted = await pdf('unknown')
  expect(redacted).toContain('Redacted')
  expect(redacted).not.toContain('2.3741235')
  await key.setInputFiles('fixtures/confidential/rehearsal.spview')
  await expect(panel).toContainText('CONFIDENTIAL_MATCH')
  await expect(panel).toContainText('2.3741235 XLM')
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 920 })
    for (const mode of ['light', 'dark']) {
      await page
        .locator('html')
        .evaluate((html, dark) => html.classList.toggle('dark', dark), mode === 'dark')
      await panel.scrollIntoViewIfNeeded()
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width)
      await panel.screenshot({ path: info.outputPath('conf-' + width + mode + '.png') })
    }
  }
  expect(await pdf('pass')).toContain('2.3741235 XLM')
  const wrong = readFileSync('fixtures/confidential/rehearsal.spview')
  wrong[75] = wrong[75]! ^ 1
  await key.setInputFiles({ name: 'wrong.spview', mimeType: 'application/octet-stream', buffer: wrong })
  await expect(panel).toContainText('CONFIDENTIAL_MISMATCH')
  await expect(panel).not.toContainText('2.3741235')
  await panel.getByRole('button', { name: 'Remove view key' }).click()
  await expect(panel).toContainText('VIEW_KEY_MISSING')
  const drop = await page.evaluateHandle(
    (bytes) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(bytes)], 'audit.spview'))
      return transfer
    },
    [...readFileSync('fixtures/confidential/rehearsal.spview')],
  )
  await panel.dispatchEvent('drop', { dataTransfer: drop })
  await expect(panel).toContainText('CONFIDENTIAL_MATCH')
  await panel.getByRole('button', { name: 'Clear receipt' }).click()
  await expect(panel).not.toContainText('CONFIDENTIAL_MATCH')
})

import { Keypair } from '../../packages/stellar/src/index'
import { CATALOG as ARRANGEMENT } from '../../packages/stellar/src/deployment'
import { dashboardCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'
import { catalog } from '../../apps/workspace-service/src/catalog'
import { runAdditiveMigrations } from '../../apps/workspace-service/src/migrations/runner'
import * as wasm from '../../generated/stemproof.js'

test('musician counters privately, buyer reaches encrypted checkout and audits the recorded Testnet settlement',
  async ({ page, browser }, info) => privateCheckout(page, browser, info, false))

test('the signed minimum gates payment until the buyer proves the encrypted transfer matches the offer',
  async ({ page, browser }, info) => privateCheckout(page, browser, info, true))

async function privateCheckout(
  primary: import('@playwright/test').Page,
  browser: import('@playwright/test').Browser,
  info: import('@playwright/test').TestInfo,
  compliance: boolean,
) {
  test.setTimeout(110_000)
  const { db, app, sql, storage } = await dashboardCatalog()
  const second = await browser.newContext()
  try {
    await runAdditiveMigrations(sql, { target: 'testnet' })
    const studio = catalog(sql, storage, 'http://localhost', ARRANGEMENT)
    app.all('/api/v3/*', (c) =>
      studio.fetch(new Request(c.req.url.replace('/api/v3/', '/api/v2/'), c.req.raw)),
    )
    const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
    const signer = Keypair.fromRawEd25519Seed(Buffer.from(pkcs8.slice(-32)))
    const wav = readFileSync('fixtures/audio/golden-chords.wav')
    const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
    const agreement = 'Authorized for the named campaign and private source handoff.'
    const { networkId, checkout, nativeSac } = ARRANGEMENT
    const grant = {
      networkId,
      checkout,
      nativeSac,
      asset: nativeSac,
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
    const form = new FormData()
    form.set(
      'metadata',
      JSON.stringify({
        title: 'Golden Chords',
        artistName: 'Test pianist',
        grant,
        grantSignature,
        agreement,
      }),
    )
    form.set('audio', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'keys.wav')
    const response = await studio.request('/api/v2/stems', { method: 'POST', body: form })
    expect(response.status, await response.text()).toBe(201)

    const other = await second.newPage()
    const page = compliance ? other : primary
    const artist = compliance ? primary : other
    for (const target of [page, artist]) {
      await target.route(/^https?:/, (r) => r.abort())
      await workspaceHost(target, app)
      await target.goto('http://localhost/#studio')
      if (target === artist)
        await target.evaluate(
          async ({ pkcs8, raw }) => {
            const privateKey = await crypto.subtle.importKey(
              'pkcs8',
              new Uint8Array(pkcs8),
              'Ed25519',
              false,
              ['sign'],
            )
            await new Promise<void>((ok, fail) => {
              const req = indexedDB.open('stemproof.sessionWallet', 1)
              req.onupgradeneeded = () => req.result.createObjectStore('keys')
              req.onerror = () => fail(req.error)
              req.onsuccess = () => {
                const db = req.result
                const tx = db.transaction('keys', 'readwrite')
                tx.objectStore('keys').put({ privateKey, rawPublicKey: new Uint8Array(raw) }, 'primary')
                tx.onabort = () => fail(tx.error)
                tx.oncomplete = () => {
                  db.close()
                  ok()
                }
              }
            })
          },
          { pkcs8: [...pkcs8], raw: [...signer.rawPublicKey()] },
        )
      await target.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
      await expect(target.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible()
    }
    await artist.goto('http://localhost/#dashboard')
    await artist.getByRole('button', { name: 'Enable encrypted offers' }).click()
    await expect(artist.getByRole('button', { name: 'Encrypted offers enabled' })).toBeVisible()
    await page.getByRole('button', { name: 'Browse recordings' }).click()
    await page
      .locator('.ar-record')
      .filter({ hasText: 'Test pianist' })
      .getByRole('button', { name: 'Add to mix' })
      .click()
    await page.getByRole('button', { name: 'Back to mix' }).click()
    await page.getByRole('button', { name: /Review licenses/ }).click()
    await page.getByLabel('Client', { exact: true }).fill('Northstar')
    await page.getByLabel('Campaign', { exact: true }).fill('Summer Launch')
    await page.locator('summary').getByText('Request permission', { exact: true }).click()
    await page.getByLabel('Recut shorter editions').check()
    await page.getByLabel('Offered price in XLM').fill('6')
    await page.getByRole('button', { name: 'Send request' }).click()
    await expect(page.getByText(/Request sent/)).toBeVisible()
    await artist.goto('http://localhost/#dashboard')
    await expect(artist.getByRole('button', { name: 'Encrypted offers enabled' })).toBeVisible()
    await artist.getByRole('button', { name: 'Open private requests' }).click()
    await artist
      .locator('summary')
      .filter({ hasText: /Golden Chords.*pending/i })
      .click()
    await artist.getByLabel('Offered price in XLM').fill('7')
    await artist.getByLabel('Encrypted ERC-7984').check()
    if (compliance) {
      await artist.getByLabel('Require a private campaign proof').check()
      const time = artist.getByLabel('Campaign use (UTC)')
      await time.fill(new Date(Date.now() + 3_600_000).toISOString().slice(0, 19))
      await artist.getByLabel('Minimum fee in XLM').fill('8')
    }
    const receipt = readFileSync('fixtures/confidential/zk-studio.conf')
    const offset = 20 + receipt.readUInt32BE(8)
    const buffer = receipt.subarray(offset, offset + receipt.readUInt32BE(12))
    const attach = async (panel: import('@playwright/test').Locator) => {
      await panel
        .getByLabel('OpenZeppelin transfer')
        .setInputFiles({ name: 'proof.xdr', mimeType: 'application/octet-stream', buffer })
      await panel.getByLabel('Auditor view key').setInputFiles('fixtures/confidential/zk-studio.spview')
      await expect(panel).toContainText('Commitment matches 7 XLM')
      await panel.getByLabel(/I backed up/).check()
    }
    await attach(artist.locator('.perm-form'))
    await artist.getByRole('button', { name: 'Export auditor view key' }).click()
    await artist.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost' })
    await artist.getByRole('button', { name: 'Copy key', exact: true }).click()
    await expect
      .poll(() => artist.evaluate(() => navigator.clipboard.readText()))
      .toBe(readFileSync('fixtures/confidential/zk-studio.spview', 'base64'))
    await artist.getByRole('button', { name: 'Clear copied key' }).click()
    await expect.poll(() => artist.evaluate(() => navigator.clipboard.readText())).toBe('')
    const saved = artist.waitForEvent('download')
    await artist.getByRole('button', { name: 'Download .spview' }).click()
    const key = await (await saved).path()
    expect(readFileSync(key)).toEqual(readFileSync('fixtures/confidential/zk-studio.spview'))
    await artist.keyboard.press('Escape')
    for (const width of [320, 390, 768, 1440]) {
      await artist.setViewportSize({ width, height: 920 })
      await artist.getByLabel('Offered price in XLM').scrollIntoViewIfNeeded()
      await expect
        .poll(() => artist.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width)
      await artist.screenshot({ path: info.outputPath('offer-' + width + '.png') })
    }
    if (compliance) {
      await artist.getByRole('button', { name: 'Sign counteroffer' }).click()
      await expect(artist.getByText(/positive minimum at or below/)).toBeVisible()
      await artist.getByLabel('Minimum fee in XLM').fill('5')
    }
    await artist.getByRole('button', { name: 'Sign counteroffer' }).click()
    await expect(artist.locator('summary').filter({ hasText: /Golden Chords.*countered/i })).toBeVisible()
    const [stored] = await sql`select request,response from license_requests`
    if (!stored) throw Error('Missing encrypted request')
    for (const field of [
      'Northstar',
      'Summer Launch',
      '60000000',
      '70000000',
      agreement,
      '"price"',
      '"agreement"',
    ]) {
      expect(JSON.stringify(stored)).not.toContain(field)
    }
    expect(stored.request.ciphertext).toBeTruthy()
    expect(stored.response.ciphertext).toBeTruthy()
    await page.getByRole('button', { name: 'Check replies' }).click()
    await page
      .locator('summary')
      .filter({ hasText: /Golden Chords.*countered/i })
      .click()
    const payment = page.locator('.conf-checkout').filter({ hasText: 'Encrypted Testnet checkout' })
    await attach(payment)
    await payment.getByLabel(/I backed up/).uncheck()
    expect(await payment.evaluate((el) => (el as HTMLFormElement).checkValidity())).toBe(false)
    await payment.getByLabel(/I backed up/).check()
    if (compliance) {
      const pay = payment.getByRole('button', { name: /Accept and pay/ })
      await expect(pay).toBeDisabled()
      const commitment = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download brief commitment' }).click()
      const expected = readFileSync(await (await commitment).path(), 'utf8')
      expect(expected).toMatch(/^[a-f0-9]{64}$/)
      await payment.getByRole('button', { name: 'Prepare campaign proof' }).click()
      const dialog = page.getByRole('dialog').last()
      const copy = page.waitForEvent('download')
      await dialog.getByRole('button', { name: 'Download commitment' }).click()
      expect(readFileSync(await (await copy).path(), 'utf8')).toBe(expected)
      await dialog.getByRole('button', { name: 'Generate proof' }).click()
      await expect(dialog).toContainText('Proof ready', { timeout: 30_000 })
      await page.keyboard.press('Escape')
      await expect(pay).toBeEnabled()
      await payment.getByLabel('Auditor view key').setInputFiles('fixtures/confidential/rehearsal.spview')
      await expect(pay).toBeDisabled()
      return
    }
    await artist.getByRole('button', { name: 'Payouts', exact: true }).click()
    const dashboard = artist.locator('.conf-payout')
    await dashboard.locator('summary').click()
    await dashboard.getByLabel('Settlement receipt').setInputFiles('fixtures/confidential/studio.conf')
    await expect(dashboard).toContainText('Use the offline verifier')
    await expect(dashboard.getByLabel(/Delivery passphrase/)).toHaveCount(0)
    await dashboard.getByLabel('Settlement receipt').setInputFiles('fixtures/confidential/zk-studio.conf')
    await expect(dashboard.getByLabel(/Delivery passphrase/)).toBeVisible()
    await expect(dashboard).toContainText('Amount redacted')
    await expect(dashboard).not.toContainText('7 XLM')
    await expect(payment.getByRole('button', { name: 'Accept and pay 7 encrypted XLM' })).toBeEnabled()
    // The proof was spent by the recorded wallets. Replay its certified result without a second submission.
    await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
    await page.getByText('Check a confidential payment', { exact: true }).click()
    const panel = page.locator('.conf-review')
    await panel.getByLabel('Settlement receipt').setInputFiles('fixtures/confidential/zk-studio.conf')
    await expect(panel).toContainText('VIEW_KEY_MISSING')
    await panel.getByLabel('Attach or drop').setInputFiles(key)
    await expect(panel).toContainText('CONFIDENTIAL_MATCH')
    await expect(panel).toContainText('7.0000000 XLM')
    await expect(panel).toContainText('UltraHonk-ZK')
    await panel.getByLabel('Attach or drop').setInputFiles('fixtures/confidential/rehearsal.spview')
    await expect(panel).toContainText('CONFIDENTIAL_MISMATCH')
  } finally {
    await second.close()
    await db.close()
  }
}
