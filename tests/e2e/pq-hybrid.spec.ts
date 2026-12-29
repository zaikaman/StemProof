import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'
import { pqKeyFromSeed, pqPopMessage, pqSign, pqVerify } from '../../generated/stemproof.js'
import { ARRANGEMENT_V4_PQ, CATALOG } from '../../packages/stellar/src/deployment'
import { Keypair } from '../../packages/stellar/src/index'
import { mountPqRoutes } from '../../apps/workspace-service/src/workspace.ts'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test.describe('CAP-87 hybrid PQ UI', () => {
  test('Publish requires the active key and keeps the grant attached through license review', async ({ page }, info) => {
    test.setTimeout(90_000)
    const { db, app, sql } = await studioCatalog()
    mountPqRoutes(app, sql, 'http://localhost')
    try {
      await workspaceHost(page, app)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      await page.goto('http://localhost/#studio')
      await button('Testnet wallet').click()
      await expect(button('Disconnect')).toBeVisible()
      await page.goto('http://localhost/#publish')
      await page.getByLabel('Choose recording').setInputFiles({
        name: 'drums.wav', mimeType: 'audio/wav', buffer: readFileSync('fixtures/audio/drums.wav'),
      })
      await button('Continue to details').click()
      await page.getByLabel('Artist', { exact: true }).fill('Mira')
      await page.getByLabel('Price in Testnet XLM').fill('2')
      await button('+90d').click()
      await button('Continue to rights & terms').click()
      await button('Insert standard terms').click()
      await page.getByLabel(/I control this recording/).check()
      const manage = page.getByRole('button', { name: /Manage ML-DSA-44/ })
      await manage.click()
      const passphrase = crypto.randomUUID()
      await page.getByLabel('PQ key passphrase').fill(passphrase)
      await button('Generate ML-DSA-44 key').click()
      await expect(page.getByText(/saved to \/api\/v4\/pq-keys/)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(manage).toBeFocused()
      const unlock = page.getByLabel('ML-DSA-44 passphrase', { exact: true })
      const existingPq = (await db.query('select id from catalog_stems where pq_key_id is not null order by id')).rows
      await unlock.fill(crypto.randomUUID())
      await button('Sign and publish').click()
      await expect(page.getByText(/Wrong passphrase/)).toBeVisible()
      await expect(unlock).toHaveValue('')
      expect((await db.query('select id from catalog_stems where pq_key_id is not null order by id')).rows).toEqual(existingPq)
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 860 })
        for (const dark of [true, false]) {
          await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
          await unlock.focus()
          await unlock.evaluate(el => el.scrollIntoView({ block: 'center' }))
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
          await page.screenshot({ path: info.outputPath('unlock-' + width + '-' + dark + '.png') })
        }
      }
      await unlock.fill(passphrase)
      await button('Sign and publish').click()
      await expect(page.getByText('Your signed recording is listed.')).toBeVisible()
      const row = page.locator('.ar-record').filter({ hasText: 'Mira' })
      await row.getByRole('button', { name: 'Add to mix' }).click()
      await button('Back to mix').click()
      await page.getByRole('button', { name: /^Review licenses/ }).click()
      await page.locator('.ar-record summary').first().click()
      await expect(page.getByText('Ed25519 + ML-DSA-44 grant')).toBeVisible()
      await page.getByText('Ed25519 + ML-DSA-44 grant').evaluate(el => el.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: info.outputPath('terms.png') })
    } finally {
      await db.close()
    }
  })

  test('opens the Publish key dialog and shows registry and key controls offline', async ({ page }) => {
    await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#publish')
    const trigger = page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: /Post-quantum signing key \(CAP-87\)/i })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(CATALOG.checkout.slice(0, 6)).first()).toBeVisible()
    await expect(dialog.getByText(CATALOG.epoch)).toBeVisible()
    await expect(dialog.getByText(/inline in hybrid orders so offline verification works without RPC access/i)).toBeVisible()
    await expect(dialog.getByLabel('PQ key passphrase')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Generate ML-DSA-44 key/i })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Close/i })).toBeVisible()
    await dialog.getByRole('button', { name: /Close/i }).click()
    await expect(dialog).toBeHidden()
  })

  test('a session wallet can rotate, self-test and restore encrypted signing keys', async ({ page }) => {
    test.setTimeout(60_000)
    const { db, app, sql } = await studioCatalog()
    mountPqRoutes(app, sql, 'http://localhost')
    try {
      await workspaceHost(page, app)
      await page.goto('http://localhost/#studio')
      await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
      await page.goto('http://localhost/#publish')
      await page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i }).click()
      const dialog = page.getByRole('dialog', { name: /Post-quantum signing key/ })
      const button = (name: string) => dialog.getByRole('button', { name, exact: true })
      await dialog.getByLabel('PQ key passphrase').fill(crypto.randomUUID())
      await button('Generate ML-DSA-44 key').click()
      await expect(dialog.getByText(/saved to \/api\/v4\/pq-keys/)).toBeVisible()
      const keys = await db.query('select deployment_epoch from pq_key_bindings')
      expect(keys.rows).toEqual([{ deployment_epoch: CATALOG.epoch }])
      await button('Run ML-DSA-44 self-test').click()
      const results = dialog.getByRole('status', { name: 'ML-DSA-44 self-test results' })
      await expect(results.getByText('PQ_MATCH')).toBeVisible()
      await expect(results.getByText('Rejected', { exact: true })).toHaveCount(3)
      await button('Rotate PQ key').click()
      await expect(dialog.getByText('Key history (2)')).toBeVisible({ timeout: 15_000 })
      const download = page.waitForEvent('download')
      await button('Export encrypted backup').click()
      const backup = await download
      expect(backup.suggestedFilename()).toMatch(/\.stemproof-pq$/)
      await dialog.getByLabel('Import backup').setInputFiles(await backup.path())
      await expect(dialog.getByText(/Imported 2 encrypted ML-DSA-44/)).toBeVisible()
      const foreign = JSON.parse(readFileSync(await backup.path(), 'utf8'))
      foreign.wallet = Keypair.random().publicKey()
      await dialog.getByLabel('Import backup').setInputFiles({
        name: backup.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(foreign)),
      })
      await expect(dialog.getByText(/belongs to a different wallet/)).toBeVisible()
      await expect(dialog.getByText(/Imported 2 encrypted ML-DSA-44/)).toHaveCount(0)
      await expect(dialog.getByText('Key history (2)')).toBeVisible()
    } finally {
      await db.close()
    }
  })

  test('shows mismatch alert and disables registry actions for legacy v4-pq keys', async ({ page }, info) => {
    test.setTimeout(60_000)
    const { db, app, sql } = await studioCatalog()
    mountPqRoutes(app, sql, 'http://localhost')
    try {
      await workspaceHost(page, app)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('http://localhost/#studio')
      await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
      await page.goto('http://localhost/#publish')
      const trigger = page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i })
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: /Post-quantum signing key/ })
      await dialog.getByLabel('PQ key passphrase').fill(crypto.randomUUID())
      await dialog.getByRole('button', { name: 'Generate ML-DSA-44 key', exact: true }).click()
      await expect(dialog.getByText(/saved to \/api\/v4\/pq-keys/)).toBeVisible()
      await page.evaluate(async (otherEpoch) => {
        const req = indexedDB.open('stemproof-standing')
        const idb = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        const tx = idb.transaction('pqKeys', 'readwrite')
        const store = tx.objectStore('pqKeys')
        const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const all = store.getAll()
          all.onsuccess = () => resolve(all.result as Array<Record<string, unknown>>)
          all.onerror = () => reject(all.error)
        })
        for (const row of rows) {
          row.deploymentEpoch = otherEpoch
          row.registeredOnChain = true
          await new Promise<void>((resolve, reject) => {
            const put = store.put(row)
            put.onsuccess = () => resolve()
            put.onerror = () => reject(put.error)
          })
        }
        idb.close()
      }, ARRANGEMENT_V4_PQ.epoch)
      await page.reload()
      await page.goto('http://localhost/#publish')
      await page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i }).click()
      const reopened = page.getByRole('dialog', { name: /Post-quantum signing key/ })
      await expect(reopened.getByText('Other deployment')).toBeVisible()
      await expect(reopened.getByRole('alert')).toContainText(ARRANGEMENT_V4_PQ.checkout.slice(0, 6))
      await expect(reopened.getByRole('alert')).toContainText(CATALOG.checkout.slice(0, 6))
      await expect(reopened.getByRole('button', { name: 'Estimate fee' })).toBeDisabled()
      await expect(reopened.getByRole('button', { name: 'Register on Testnet' })).toBeDisabled()
      await expect(reopened.getByRole('button', { name: 'Verify get_pq_key' })).toBeDisabled()
      await expect(reopened.getByRole('button', { name: 'Rotate PQ key' })).toBeEnabled()
      for (const [width, height] of [[1440, 900], [390, 844], [320, 740]] as const) {
        await page.setViewportSize({ width, height })
        for (const dark of [true, false]) {
          await page.evaluate(d => document.documentElement.classList.toggle('dark', d), dark)
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
          expect(await reopened.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
          await page.screenshot({ path: info.outputPath(`mismatch-${width}-${dark ? 'dark' : 'light'}.png`) })
        }
      }
    } finally {
      await db.close()
    }
  })

  test('exposes the WASM ML-DSA-44 functions', () => {
    expect(typeof pqKeyFromSeed).toBe('function')
    expect(typeof pqPopMessage).toBe('function')
    expect(typeof pqSign).toBe('function')
    expect(typeof pqVerify).toBe('function')
  })
})
