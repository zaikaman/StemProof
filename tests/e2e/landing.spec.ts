import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'

const home = pathToFileURL('dist/product/studio/index.html').href

test('offline landing previews the mix and reaches the verifier', async ({ page }) => {
  test.setTimeout(60000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(home)
  await expect(page.getByRole('link', { name: 'Studio', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'From first stem to signed WAV.' })).toBeVisible()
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
  await expect(page.getByRole('link', { name: 'Browse stems' })).toHaveAttribute('href', '#marketplace')
  const position = page.getByRole('slider', { name: 'Northstar playback position' })
  await position.fill('4')
  await position.press('ArrowRight')
  await expect(position).toHaveValue('4.1')
  await page.getByRole('button', { name: 'Play mix' }).click()
  await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(4.1)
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
  await expect(page.getByText(/Find compatible/)).toBeVisible()
  const scoring = page.getByRole('button', { name: 'Video scoring' })
  // Wait for the chapter transition to settle before keyboard activation.
  await scoring.click({ trial: true })
  await scoring.press('Enter')
  await expect(page.getByRole('link', { name: 'Open Studio' })).toHaveAttribute('href', '#studio')
  await page.getByRole('button', { name: 'Bass Solo' }).click()
  await expect(page.getByRole('button', { name: 'Bass Full mix' })).toHaveAttribute('aria-pressed', 'true')
  const records = await page.locator('.pressing .lp').elementHandles()
  expect(records).toHaveLength(3)
  await page.getByRole('button', { name: 'Scroll to Musicians' }).click()
  await expect(page.getByRole('link', { name: 'Publish a stem' })).toHaveAttribute('href', '#publish')
  for (const [i, name] of ['Drums', 'Bass', 'Keys'].entries()) {
    const sleeve = page.locator('.press-jacket').nth(i)
    await expect(sleeve).toBeInViewport()
    await expect(sleeve).toContainText(name)
  }
  await page.getByRole('button', { name: 'Scroll to Payment' }).click()
  await expect(page.locator('.payout-hub')).toBeInViewport()
  await expect(page.locator('.payout-hub')).toContainText('9test XLM')
  for (const record of records) expect(await record.isVisible()).toBe(true)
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
  await expect(page.locator('.copies p')).toContainText('timed comments')
  await page.getByRole('button', { name: 'Production' }).click()
  await expect(page.locator('.copies p')).toContainText('source sharing')
  await page.getByRole('button', { name: 'Listening' }).click()
  await expect(page.locator('.copies p')).toContainText('only the stereo mix')
  await page.getByRole('button', { name: 'Scroll to Campaigns' }).click()
  await page.getByRole('button', { name: 'Campaign B' }).click()
  await expect(page.getByText(/Master B matches Campaign B/)).toBeVisible()
  await expect(page.locator('.sunrise')).toHaveCSS('opacity', '0')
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
    if (step === 'Payment') await expect(page.locator('.payout-hub')).toBeInViewport()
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
  await expect(page.getByRole('link', { name: 'Open Studio' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Back to top' }).click()
  await expect(page.locator('.stage')).toHaveAttribute('data-chapter', '0')
  await page.goto(home + '#verify')
  await page.reload()
  await expect(page.getByTestId('wav-a')).toBeAttached()
})

test.describe('static touch layout', () => {
  test.use({ hasTouch: true, reducedMotion: 'no-preference' })

  test('phone and tablet skip desktop effects even while playing', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(home)
    await page.getByRole('button', { name: 'Play mix' }).click()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    for (const [width, height] of [[390, 844], [1024, 768]] as const) {
      await page.setViewportSize({ width, height })
      await expect(page.locator('.m-landing')).toBeVisible()
      await expect(page.locator('canvas, .pressing, .record-split, .preview-timeline')).toHaveCount(0)
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
      expect(await page.locator('.m-landing *').evaluateAll(nodes => nodes.some(node => {
        const style = getComputedStyle(node)
        return style.transform.startsWith('matrix3d') || style.transformStyle === 'preserve-3d'
      }))).toBe(false)
      await page.locator('.m-step').click()
    }
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
  })
})
