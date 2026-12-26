import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'
import { pqKeyFromSeed, pqPopMessage, pqSign, pqVerify } from '../../generated/stemproof.js'
import { ARRANGEMENT_V4_PQ } from '../../packages/stellar/src/deployment'
import { mountPqRoutes } from '../../apps/workspace-service/src/workspace.ts'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test.describe('CAP-87 hybrid PQ UI', () => {
  test('opens the Publish key dialog and shows registry and key controls offline', async ({ page }) => {
    await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#publish')
    const trigger = page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: /Post-quantum signing key \(CAP-87\)/i })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(ARRANGEMENT_V4_PQ.checkout.slice(0, 6))).toBeVisible()
    await expect(dialog.getByText(ARRANGEMENT_V4_PQ.epoch)).toBeVisible()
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
      expect(keys.rows).toEqual([{ deployment_epoch: ARRANGEMENT_V4_PQ.epoch }])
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
