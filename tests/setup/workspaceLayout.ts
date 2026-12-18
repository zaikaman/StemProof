import { expect, type Page, type TestInfo } from '@playwright/test'

export async function checkWorkspaceLayout(page: Page, info: TestInfo, name: string) {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => document.fonts.ready)
    const modal = page.getByRole('dialog')
    const landmark = await modal.count() ? modal : page.getByRole('main')
    await expect(landmark).toBeVisible()
    await page.screenshot({ path: info.outputPath(name + '-' + width + '.png'), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width)
    expect(await landmark.evaluate(el => el.scrollWidth - el.clientWidth), name).toBeLessThanOrEqual(0)
  }
}

export async function checkConsole(page: Page, info: TestInfo, name: string) {
  const initial = page.viewportSize()
  const dark = await page.locator('html.dark').count()
  const toggle = page.getByRole('button', { name: 'Toggle color theme' })
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => document.fonts.ready)
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html.dark').count() !== Number(theme === 'dark')) await toggle.click()
      await page.screenshot({ path: info.outputPath(name + '-' + width + '-' + theme + '.png'), fullPage: true })
      expect(await page.locator('main').evaluate(el => Math.max(
        el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth,
      )), name).toBeLessThanOrEqual(0)
    }
  }
  if (await page.locator('html.dark').count() !== dark) await toggle.click()
  if (initial) await page.setViewportSize(initial)
}
