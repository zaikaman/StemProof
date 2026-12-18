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
