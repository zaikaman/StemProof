import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'
import { pqKeyFromSeed, pqPopMessage, pqSign, pqVerify } from '../../generated/stemproof.js'
import { ARRANGEMENT_V4_PQ } from '../../packages/stellar/src/deployment'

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

  test('exposes the WASM ML-DSA-44 functions', () => {
    expect(typeof pqKeyFromSeed).toBe('function')
    expect(typeof pqPopMessage).toBe('function')
    expect(typeof pqSign).toBe('function')
    expect(typeof pqVerify).toBe('function')
  })
})
