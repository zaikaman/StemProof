import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

for (const width of [320, 1280]) {
  test(`website connects home, studio and verifier at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(pathToFileURL('apps/verifier/dist/index.html').href)
    const openApp = page.getByRole('link', { name: 'Open app' })
    await expect(openApp).toBeInViewport({ ratio: 1 })
    await openApp.click()
    await page.getByRole('button', { name: 'Skip tour' }).click()
    await expect(page.getByRole('heading', { name: 'What would you like to do?' })).toBeVisible()

    await page.evaluate(() => {
      ;(window as unknown as { __spa?: boolean }).__spa = true
    })

    const sidebar = page.locator('aside[aria-label="Sidebar"]')
    if (width >= 900) {
      await expect(page.getByRole('button', { name: 'Toggle menu' })).toBeHidden()
      await expect(page.getByRole('button', { name: 'Close navigation' })).toHaveCount(0)
      await expect(sidebar).toBeVisible()
      const expandedBox = await sidebar.boundingBox()
      expect(expandedBox?.width).toBeGreaterThanOrEqual(200)

      await page.getByRole('button', { name: 'Collapse sidebar' }).click()
      await expect(sidebar).toBeVisible()
      await expect(page.locator('aside[aria-label="Sidebar"] .fc-nav-label').first()).toBeHidden()
      await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
      await expect(async () => {
        const box = await sidebar.boundingBox()
        expect(box?.width).toBeLessThanOrEqual(72)
      }).toPass()
    } else {
      await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeHidden()
      await page.getByRole('button', { name: 'Toggle menu' }).click()
      await expect(page.locator('aside[aria-label="Mobile navigation"]')).toBeVisible()
      await page.getByRole('button', { name: 'Close navigation' }).click()
      await expect(page.locator('aside[aria-label="Mobile navigation"]')).toHaveCount(0)
    }

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('link', { name: /Workspace/ }).click()
    await expect(page).toHaveURL(/#workspace$/)
    await expect(page.getByRole('heading', { name: 'Open a testnet workspace' })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width >= 900) {
      await expect(sidebar).toBeVisible()
      const persistedRailBox = await sidebar.boundingBox()
      expect(persistedRailBox?.width).toBeLessThanOrEqual(72)
      await page.getByRole('button', { name: 'Expand sidebar' }).click()
      await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveCount(0)
      await expect(async () => {
        const box = await sidebar.boundingBox()
        expect(box?.width).toBeGreaterThanOrEqual(200)
      }).toPass()
    } else {
      await page.getByRole('button', { name: 'Toggle menu' }).click()
    }
    await page.getByRole('link', { name: 'Requests' }).click()
    await page.locator('#signing-setup > summary').click()
    await expect(page.getByLabel('Key role')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'Library' }).click()
    await page.getByRole('link', { name: /^Examples/ }).click()
    await expect(page.getByText('Historical testnet purchases')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'Verify a file' }).click()
    await expect(page.getByRole('heading', { name: 'Review a mix' })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'StemProof home' }).click()
    await expect(page.getByRole('heading', { name: 'StemProof' })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)
  })
}

test('studio campaign details, signing options and theme toggle fit a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(pathToFileURL('apps/verifier/dist/studio/index.html').href)

  await page.getByRole('button', { name: 'Toggle color theme' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('button', { name: 'Toggle color theme' }).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)

  await page.getByRole('button', { name: 'Toggle menu' }).click()
  await page.getByRole('button', { name: 'Examples' }).click()
  await page.getByText('Campaign B', { exact: true }).click()
  await expect(page.locator('details[open]').getByText('Transaction', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.getByRole('button', { name: 'Toggle menu' }).click()
  await page.getByRole('button', { name: 'Contributor' }).click()
  await page.locator('#signing-setup:not([open]) > summary').click()
  const passphrase = page.getByLabel('Passphrase', { exact: true })
  await passphrase.fill('temporary input')
  await page.getByRole('button', { name: 'Use existing' }).click()
  await expect(passphrase).toHaveValue('')
  await expect(page.getByLabel('Encrypted key file')).toBeVisible()
  await expect(page.getByLabel('Confirm passphrase')).toHaveCount(0)
  await page.getByRole('button', { name: 'Create new' }).click()
  await expect(page.getByLabel('Confirm passphrase')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
