import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'
import { checkConsole, checkWorkspaceLayout } from '../setup/workspaceLayout'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { reviewPage, outcome } from './review-fixture'
import { offlineStudio, selectFiles } from './recut-fixture'

for (const colorScheme of ['light', 'dark'] as const)
  test('keyboard and 200% desktop reflow in ' + colorScheme, async ({ page }, info) => {
    test.setTimeout(60000)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 640, height: 400 })
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(640)
    await reviewPage(page)
    await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
    await outcome(page, 'a', 'Pass')
    await fits()
    if (colorScheme === 'light') await checkConsole(page, info, 'evidence')
    await page.getByRole('tab', { name: 'Listen' }).press('End')
    await expect(page.getByRole('tab', { name: 'Checks' })).toBeFocused()
    const details = page.getByRole('button', { name: 'Details', exact: true }).first()
    await details.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('Structure')
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()
    await page.getByRole('tab', { name: 'Agreements' }).click()
    const key = page.getByRole('button', { name: 'Drums key' })
    await key.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(key).toBeFocused()
    const pdf = page.waitForEvent('download')
    await page.getByTestId('pdf-a').press('Enter')
    expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/)
    const contrast = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement)
      const luminance = (token: string) => {
        const hex = styles.getPropertyValue(token).trim()
        const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        return rgb.reduce(
          (sum, n, i) =>
            sum + [0.2126, 0.7152, 0.0722][i]! * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4),
          0.05,
        )
      }
      return ['--pass', '--fail', '--unknown', '--info', '--ink'].map((token) => {
        const ratio = luminance(token) / luminance('--bg-base')
        return Math.max(ratio, 1 / ratio)
      })
    })
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5)
    await offlineStudio(page)
    await selectFiles(page)
    await page.getByRole('button', { name: 'Verify original' }).press('Enter')
    await page.getByLabel('Move selection').press('ArrowRight')
    await expect(page.getByLabel('Start frame')).toHaveValue('1')
    const recutColors = () => page.locator('canvas').evaluate(canvas => [
      getComputedStyle(canvas.parentElement!).backgroundColor,
      (canvas as HTMLCanvasElement).getContext('2d')!.fillStyle,
    ])
    const initialColors = await recutColors()
    await page.getByRole('button', { name: 'Toggle color theme' }).click()
    await expect.poll(async () => (await recutColors()).every((value, i) => value !== initialColors[i])).toBe(true)
    await expect(page.getByLabel('Start frame')).toHaveValue('1')
    await page.screenshot({ path: info.outputPath('recut-from-' + colorScheme + '.png'), fullPage: true })
    await fits()
  })

test('workspace routes support keyboard navigation, focus return and mobile reflow', async ({ page }, info) => {
  test.setTimeout(90000)
  const { db, app } = await studioCatalog()
  try {
    await workspaceHost(page, app)
    await page.goto('http://localhost/#marketplace')
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible()
    await page.getByLabel('Marketplace pagination page size').selectOption('36')
    await page.getByLabel('Sort stems').selectOption('title')
    const artist = page.locator('.mp-card').filter({ hasText: 'bass' }).getByRole('button', { name: 'Controlled session 2', exact: true })
    await expect(artist).toBeVisible()
    const layout = (name: string) => checkWorkspaceLayout(page, info, name)
    await layout('marketplace')
    const filters = page.getByRole('button', { name: 'Filters', exact: true })
    await filters.click()
    const key = page.getByRole('combobox', { name: 'Musical key' })
    await key.click()
    await page.keyboard.press('Escape')
    await expect(key).toBeVisible()
    await key.press('Escape')
    await expect(filters).toBeFocused()
    await artist.press('Enter')
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Play bass' })).toBeVisible()
    await layout('profile')
    await page.keyboard.press('Escape')
    await expect(artist).toBeFocused()
    await page.goto('http://localhost/#projects')
    await expect(page.getByRole('heading', { name: 'Start your first project' })).toBeVisible()
    await expect(page.getByLabel('Search projects')).toHaveCount(0)
    await layout('empty-projects')
    await page.getByRole('link', { name: 'Open Studio', exact: true }).press('Enter')
    await page.getByRole('button', { name: 'Publish recording' }).press('Enter')
    const payout = page.getByRole('button', { name: 'Connect', exact: true })
    await payout.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Connect wallet' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(payout).toBeFocused()
    await expect(page.getByLabel('Listing preview')).toHaveCount(0)
    await layout('empty-publish')
    for (const [route, title] of [['dashboard', 'Musician dashboard'],
      ['library', 'Purchased library'], ['studio', 'Studio']] as const) {
      await page.goto('http://localhost/#' + route)
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
      if (route === 'dashboard') await expect(page.getByRole('button', { name: 'Use Testnet wallet' })).toBeVisible()
      await layout(route)
      const menu = page.getByRole('button', { name: 'Toggle menu' })
      await menu.press('Enter')
      const mobile = page.getByRole('navigation', { name: 'Mobile primary navigation' })
      await expect(mobile).toBeVisible()
      await expect(mobile.getByRole('link', { name: 'Projects' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(menu).toBeFocused()
    }
    const projects = page.getByRole('button', { name: 'Mix projects' })
    await projects.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Mix projects' })).toBeVisible()
    await layout('projects')
    await page.keyboard.press('Escape')
    await expect(projects).toBeFocused()
    await page.goto('http://localhost/#review/' + 'a'.repeat(43))
    await expect(page.getByRole('heading', { name: 'Review unavailable' })).toBeVisible()
    await layout('unavailable')
  } finally { await db.close() }
})

test('small-screen dialogs keep precision fields, help results and signed text accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 670 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  const app = pathToFileURL('dist/product/studio/index.html').href
  await page.goto(app + '#studio')
  await page.getByLabel('Add WAV files').setInputFiles('fixtures/audio/drums.wav')
  await page.getByLabel('Start (s)').fill('0.25')
  const tools = page.getByRole('button', { name: 'Mix projects' })
  await tools.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Project name')).toBeVisible()
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Escape')
  await expect(tools).toBeFocused()
  await page.getByRole('button', { name: 'Help', exact: true }).click()
  await page.getByLabel('Search help').fill('share')
  const result = dialog.getByRole('button', { name: 'Save and share' })
  await expect(result).toHaveAttribute('aria-expanded', 'true')
  await result.press('Enter')
  await expect(result).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Escape')

  // Navigate in place so the studio and verifier stylesheets are loaded together.
  await page.goto(app + '#verify')
  await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
  await page.getByRole('button', { name: 'More review options' }).click()
  const files = page.locator('.trust-toolbar.review-files')
  await expect(files).toBeVisible()
  await expect(files).toHaveCSS('padding-top', '0px')
  expect(await files.locator('label').evaluateAll(labels => {
    const [a, b] = labels.map(label => label.getBoundingClientRect())
    return Math.max(b!.left - a!.right, b!.top - a!.bottom)
  })).toBeGreaterThanOrEqual(8)
  await page.getByLabel('Open campaign and recordings').setInputFiles([
    'fixtures/masters/a.wav', 'fixtures/briefs/a.json', 'fixtures/trust/policy.json', 'fixtures/trust/validators.toml',
  ])
  await expect(page.getByTestId('status-a')).toContainText('Pass')
  await page.getByRole('tab', { name: 'Agreements' }).click()
  await page.getByRole('button', { name: 'Verified original agreement' }).first().click()
  await expect(dialog.locator('pre')).toHaveCSS('white-space', 'pre-wrap')
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
})
