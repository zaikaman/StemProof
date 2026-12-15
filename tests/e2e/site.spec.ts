import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

for (const width of [320, 1024, 1440]) {
  test(`workspace headings stay aligned across destinations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 320 ? 'light' : 'dark' })
    const site = pathToFileURL('apps/verifier/dist/index.html').href
    await page.goto(site + '#app')
    await page.getByRole('button', { name: 'Skip tour' }).click()
    const layout = () =>
      page.locator('main .fc-page-title').evaluate((title) => {
        const { x, y } = title.getBoundingClientRect()
        const { fontSize, lineHeight, fontWeight } = getComputedStyle(title)
        return { x, y, fontSize, lineHeight, fontWeight }
      })
    const home = await layout()
    for (const [route, heading] of [
      ['verify', 'Review a mix'],
      ['reviewer', 'Confirm a team independently'],
      ['projects', 'Projects on this device'],
      ['contributor', 'Review a contribution'],
      ['invited', 'You’ve been invited to play'],
      ['team', 'Collaborate with local files'],
      ['workspace', 'Open a testnet workspace'],
      ['editor', 'Recut a licensed master'],
      ['settings', 'Studio settings'],
      ['templates', 'Library'],
      ['examples', 'Historical testnet purchases'],
      ['listen', 'Can you hear a difference?'],
      ['new', 'Name your campaign'],
    ] as const) {
      await page.goto(site + '#' + route)
      await expect(page.locator('main .fc-page-title')).toHaveText(heading)
      expect(await layout(), route).toEqual(home)
      // The registration marks extend beyond the inner frame into the workspace gutters.
      expect(
        await page.locator('.fc-scroll-area').evaluate((el) => el.scrollWidth - el.clientWidth),
        route,
      ).toBeLessThanOrEqual(1)
    }
  })
}

test('mobile reviewer navigation restores focus and keeps work when changing methods', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 })
  await page.goto(pathToFileURL('apps/verifier/dist/index.html').href + '#verify')
  const menu = page.getByRole('button', { name: 'Toggle menu' })
  await menu.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Mobile navigation' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.press('Enter')
  await page.getByRole('link', { name: 'Settings', exact: true }).press('Enter')
  await page.getByRole('link', { name: /Independent reviewer/ }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Confirm a team independently' })).toBeVisible()
  await menu.press('Enter')
  await expect(page.locator('dialog nav [aria-current=page]')).toHaveAttribute('href', '#settings')
  await page.keyboard.press('Escape')
  const create = page.getByRole('button', { name: 'Create a team file' })
  const check = page.getByRole('button', { name: 'Check existing review files' })
  await create.press('Enter')
  const label = page.getByLabel('Signer 1 label')
  await label.fill('Drums')
  await check.press('Enter')
  await expect(label).toBeHidden()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await create.press('Enter')
  await expect(label).toHaveValue('Drums')
  await check.press('Enter')
  await expect(page.getByLabel('Reviewed policy')).toHaveValue(/policy.json$/)
  await page.getByText('Review checklist').press('Enter')
  await expect(page.getByText('Contact each signer')).toBeVisible()
})

for (const width of [320, 1280]) {
  test(`website connects home, studio and verifier at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(pathToFileURL('apps/verifier/dist/index.html').href)
    await expect(page.locator('.promise')).toContainText('License music for ads')
    await expect(page.locator('.promise')).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('link', { name: 'Try interactive demo' })).toBeInViewport({ ratio: 1 })
    const openApp = page.getByRole('link', { name: 'Open StemProof' })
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
    await page.getByRole('link', { name: 'Inbox' }).click()
    await page.getByRole('link', { name: /Respond to a producer/ }).click()
    await page.getByRole('button', { name: 'Set up or unlock a signing key' }).click()
    await expect(page.getByLabel('Key role')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'Projects', exact:true }).click()
    await page.getByRole('link', { name: 'Library',exact:true }).click()
    await page.getByRole('link', { name: /^Examples/ }).click()
    await expect(page.getByText('Historical testnet purchases')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true)

    if (width < 900) await page.getByRole('button', { name: 'Toggle menu' }).click()
    await page.getByRole('link', { name: 'Verify',exact:true }).click()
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
  await expect(page.locator('.example-card').getByText('Transaction', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.getByRole('button', { name: 'Toggle menu' }).click()
  await page.getByRole('button', { name: 'Contributor' }).click()
  await page.getByRole('button', { name: 'Set up or unlock a signing key' }).click()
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
