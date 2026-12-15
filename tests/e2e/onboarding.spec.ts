import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'

const site = pathToFileURL('dist/product/studio/index.html').href

test('Home automatically welcomes once, restores focus and replays on demand', async ({ page }) => {
  await page.goto(site + '#app')
  const intro = page.getByRole('dialog', { name: /What brings you/ })
  await expect(intro).toBeVisible()
  await expect(page.locator('.home-tasks a').first()).toBeHidden()
  await expect(page.getByText('What would you like to do?')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Create a mix for a client' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Play preview' })).toBeVisible()
  await page.keyboard.press('Escape')
  const replay = page.getByRole('button', { name: 'Choose a task' })
  await expect(replay).toBeFocused()
  await page.reload()
  await expect(replay).toBeVisible()
  await expect(intro).toHaveCount(0)
  await replay.click()
  await expect(intro).toBeVisible()
  await page.getByRole('button', { name: 'Bass', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause preview' })).toBeVisible()
  await expect(page.locator('.welcome-transport button[aria-pressed=true]')).toHaveText('Bass')
  await expect
    .poll(() => page.locator('.deck-label').evaluate((el) => getComputedStyle(el).transform))
    .not.toBe('none')
  await page.getByRole('button', { name: 'Create a mix for a client' }).click()
  await expect(page.locator('.deck-scene')).toHaveAttribute('data-playing', 'false')
  await expect(page.getByText('Produce the mix')).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(intro).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create a mix for a client' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Produce the mix')).toBeVisible()
  await page.locator('.home-tasks a[href="#new"]').click()
  await expect(page.getByLabel('Project name')).toBeVisible()
  await expect(page.locator('.driver-overlay')).toHaveCount(0)
  await page.goBack()
  await expect(replay).toBeVisible()
})

for (const [width, height] of [
  [320, 568],
  [701, 360],
  [1280, 800],
] as const) {
  test('tour keeps actions clear and opens the real comparison at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 320 ? 'dark' : 'light' })
    await page.goto(site + '#app')
    await page.getByRole('button', { name: 'Play preview' }).click()
    await expect(page.locator('.deck-scene')).toHaveAttribute('data-playing', 'true')
    expect(await page.locator('.deck').evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
    const card = page.locator('.studio-tour')
    for (const step of ['new', 'contributor', 'verify', 'editor', 'listen']) {
      const index = ['new', 'contributor', 'verify', 'editor', 'listen'].indexOf(step)
      await page.locator('.intent-list button').nth(index).click()
      const target = page.locator('.driver-active-element')
      await expect(target).toHaveAttribute('href', '#' + step)
      await expect(card).toBeVisible()
      await expect(card).toBeInViewport({ ratio: 0.99 })
      const [a, b] = await Promise.all([target.boundingBox(), card.boundingBox()])
      expect(Math.max(a!.y - b!.y - b!.height, b!.y - a!.y - a!.height)).toBeGreaterThan(10)
      await card.getByRole('button', { name: step === 'listen' ? 'Continue' : 'Back' }).click()
    }
    await expect(page.getByRole('button', { name: 'Check both licenses' })).toBeVisible()
    await page.getByText('Return home').click()
    await expect(page.getByRole('button', { name: 'Choose a task' })).toBeVisible()
  })
}

test('direct links stay open and the local motion setting applies on first visit', async ({ page }) => {
  await page.goto(site + '#settings')
  await page.getByLabel('Reduce motion').check()
  await page.goto(site + '#app')
  await expect(page.locator('.welcome')).toBeVisible()
  await expect(page.locator('body')).toHaveClass(/driver-simple/)
  expect(await page.locator('.deck').evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
  await page.getByRole('button', { name: 'Skip tour' }).click()
  await page.goto(site + '#settings')
  await page.getByRole('button', { name: 'Restart on Home' }).click()
  await page.goto(site + '#app')
  await expect(page.getByRole('dialog', { name: /What brings you/ })).toBeVisible()
})
