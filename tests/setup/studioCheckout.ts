import { expect, type Page } from '@playwright/test'

// Select the original three-wallet score even when other packs share instrument names.
// Stop at review so the offline suite never broadcasts a transaction.
export async function reviewStudioCheckout(page: Page, repetitions = 1) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Browse recordings').click()
  await page.getByLabel('Musical pack').selectOption('First Session')
  const dialog = page.getByRole('dialog')
  for (const name of ['drums', 'bass', 'keys']) {
    const recording = dialog.locator('.ar-record').filter({ hasText: name })
    await recording.getByRole('button', { name: 'Add preview' }).click()
    await expect(recording).toContainText('In mix')
  }
  await button('Back to mix').click()
  if (repetitions > 1) {
    await expect(page.locator('.ar-channel')).toHaveCount(3)
    for (const channel of await page.locator('.ar-channel').all()) {
      await channel.locator('.ar-clip').first().click()
      for (let n = 1; n < repetitions; n++) {
        await channel.getByRole('button', { name: 'Repeat', exact: true }).click()
        await expect(channel.locator('.ar-clip')).toHaveCount(n + 1)
      }
    }
  }
  await button('Review licenses · 6 XLM').click()
  const review = page.getByRole('region', { name: 'Studio licensing' })
  await expect(review.locator('.ar-record')).toHaveCount(3)
  await expect(review.locator('.license-sum')).toContainText('3 payout wallets')
  await expect(review.locator('.license-sum strong')).toHaveText('6 XLM')
  await review.getByLabel('Client').fill('Northstar')
  await review.getByLabel('Campaign', { exact: true }).fill('Spring')
  await review.getByLabel(/I confirm the campaign/).check()
  const pay = button('License mix for 6 Testnet XLM')
  await expect(pay).toBeEnabled()
  return pay
}
