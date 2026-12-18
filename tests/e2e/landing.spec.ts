import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'

const home = pathToFileURL('dist/product/studio/index.html').href

test('offline landing previews the mix and reaches the verifier', async ({ page }) => {
  test.setTimeout(60000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(home)
  await expect(page.getByRole('link', { name: 'Studio', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'StemProof' })).toBeVisible()
  await expect(page.locator('.promise')).toContainText(/offline/i)
  await expect(page.getByTestId('wav-a')).toHaveCount(0)
  await page.getByRole('button', { name: 'FAQ' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByText('Can I pay musicians with real money?').click()
  await expect(page.getByRole('dialog')).toContainText('no cash value')
  const original = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 670 })
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('no cash value')
  await page.setViewportSize(original)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Play mix' }).click()
  await expect
    .poll(() =>
      page
        .locator('.equalizer i')
        .evaluateAll((nodes) =>
          nodes.some((n) => Number((n as HTMLElement).style.transform.match(/scaleY\(([\d.]+)/)?.[1]) > 0.93),
        ),
    )
    .toBe(true)
  await page.getByRole('button', { name: 'How it works' }).click()
  await expect(page.getByRole('link', { name: 'Marketplace' })).toHaveAttribute('href', '#marketplace')
  await expect(page.getByText(/Compatibility Engine/)).toBeVisible()
  await page.getByRole('button', { name: 'Bass Solo' }).click()
  await expect(page.getByRole('button', { name: 'Bass Full mix' })).toHaveAttribute('aria-pressed', 'true')
  for (const step of ['Musicians', 'Payment']) {
    await page.getByRole('button', { name: 'Scroll to ' + step }).click()
    if (step === 'Musicians') await expect(page.getByRole('link', { name: 'Publish a stem' })).toHaveAttribute('href', '#publish')
  }
  await expect(page.locator('.payment-story')).toContainText('Stellar testnet')
  await page.getByRole('button', { name: 'Scroll to Recut' }).click()
  await page.getByRole('button', { name: /Play recut/ }).click()
  await expect(page.getByRole('button', { name: /Play recut/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.counter')).toHaveText('01')
  await page.getByRole('button', { name: 'Stop tape' }).click()
  await expect(page.locator('.counter')).toHaveText('00')
  await page.getByRole('button', { name: 'Cue original' }).click()
  await expect(page.getByRole('button', { name: /Play original/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Scroll to Proof' }).click()
  await expect(page.getByRole('heading', { name: 'Proof in the WAV' })).toBeVisible()
  await page.getByRole('button', { name: 'Scroll to Delivery' }).click()
  await page.getByRole('button', { name: 'Listening' }).click()
  await expect(page.locator('.copies p')).toContainText('only the stereo mix')
  await page.getByRole('button', { name: 'Scroll to Campaigns' }).click()
  await page.getByRole('button', { name: 'Campaign B' }).click()
  await expect(page.getByText(/Master B matches Campaign B/)).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('link', { name: 'Check your WAV' }).click()
  await expect(page.getByTestId('wav-a')).toBeAttached()
  await page.getByRole('link', { name: 'StemProof home' }).click()
  await expect(page.locator('.stage')).toHaveAttribute('data-chapter', '0')
  expect(errors).toEqual([])
})

test('mobile reduced motion and direct verifier link', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(home)
  for (const step of ['Stems', 'Musicians', 'Payment', 'Recut', 'Proof', 'Delivery', 'Campaigns']) {
    await page.getByRole('button', { name: 'Scroll to ' + step }).click()
    if (step === 'Musicians') await expect(page.getByRole('link', { name: 'Publish a stem' })).toHaveAttribute('href', '#publish')
  }
  await page.getByRole('button', { name: 'Campaign B' }).click()
  await page.getByRole('button', { name: 'Scroll to Report' }).click()
  const front = page.locator('.page-proof[data-front="true"]')
  await expect(front).toContainText('Master B')
  const campaign = front.locator('.finding').filter({ hasText: 'Campaign B' })
  await expect(campaign.locator('b')).toHaveText('Pass')
  await page.getByRole('button', { name: 'Mismatch' }).click()
  await expect(front).toContainText('Master A')
  await expect(campaign.locator('b')).toHaveText('Mismatch')
  await expect(page.locator('.report-story [aria-live]')).toContainText('another campaign')
  await page.getByRole('button', { name: 'Pass' }).click()
  await expect(front).toContainText('Master B')
  await page.getByRole('button', { name: 'Scroll to Finale' }).click()
  await expect(page.getByRole('link', { name: 'Launch StemProof' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Back to top' }).click()
  await expect(page.locator('.stage')).toHaveAttribute('data-chapter', '0')
  await page.goto(home + '#verify')
  await page.reload()
  await expect(page.getByTestId('wav-a')).toBeAttached()
})
