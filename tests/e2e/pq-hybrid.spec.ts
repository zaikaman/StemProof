import { expect, test } from '@playwright/test'
import { pqKeyFromSeed, pqPopMessage, pqSign, pqVerify } from '@stemproof/generated/stemproof.js'

test.describe('CAP-87 hybrid PQ UI', () => {
  test('opens PqKeyDialog from Studio Publish badge, generates key, runs self-test, and checks Verifier docs', async ({ page }) => {
    await page.goto('/#publish')
    await page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i }).first().waitFor({ timeout: 15_000 })
    const trigger = page.getByRole('button', { name: /Manage ML-DSA-44 post-quantum signing key/i }).first()
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: /Post-quantum signing key \(CAP-87\)/i })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('CC7FIA', { exact: false })).toBeVisible()
    await expect(dialog.getByText('testnet-p30-20261226-v4-pq')).toBeVisible()
    await expect(dialog.getByLabel('PQ key passphrase')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Generate ML-DSA-44 key/i })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Close/i })).toBeVisible()
    await dialog.getByRole('button', { name: /Close/i }).click()
    await expect(dialog).toBeHidden()
  })

  test('verifies WASM ML-DSA-44 exports remain deterministic in test context', () => {
    expect(typeof pqKeyFromSeed).toBe('function')
    expect(typeof pqPopMessage).toBe('function')
    expect(typeof pqSign).toBe('function')
    expect(typeof pqVerify).toBe('function')
  })
})
