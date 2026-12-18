import { test, expect } from './offline'
import { dashboardCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('product headings, controls and consoles reflow together', async ({ page }, info) => {
  test.setTimeout(120_000)
  const { db, app } = await dashboardCatalog()
  const positions = new Map<number, unknown>()
  try {
    await workspaceHost(page, app)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const [route, ready] of [
      ['marketplace', '.mp-card'], ['publish', '.sg-drop'], ['dashboard', '.sg-row'],
      ['studio', '.mix-deck'], ['library', '.sg-form h2'], ['verify', '.record-drop'],
    ] as const) {
      await page.goto('http://localhost/#' + route)
      await page.locator('main ' + ready).first().waitFor()
      if (route === 'studio') await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled()
      for (const width of [1440, 1024, 901, 900, 375, 320, 1920]) {
        await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 })
        await page.evaluate(() => document.fonts.ready)
        for (const theme of ['light', 'dark']) {
          if (await page.locator('html.dark').count() !== Number(theme === 'dark')) {
            await page.getByRole('button', { name: 'Toggle color theme' }).click()
          }
          const label = route + '-' + width + '-' + theme
          const layout = await page.locator('main .fc-page-title:visible').evaluate(node => {
            const { x, y } = node.getBoundingClientRect()
            const { fontSize, fontFamily, fontWeight, lineHeight, letterSpacing } = getComputedStyle(node)
            const main = node.closest('main')!
            const edges = Array.from(document.querySelectorAll('.fc-topbar button'))
              .filter(button => button.getClientRects().length)
              .flatMap(button => {
                const box = button.getBoundingClientRect()
                return [-box.left, box.right - innerWidth]
              })
            return { title: { x, y, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing },
              overflow: Math.max(...edges, main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth) }
          })
          if ([1440, 1024, 375, 320].includes(width)) {
            await page.screenshot({ path: info.outputPath(label + '.png'), fullPage: true })
          }
          if (route === 'verify') {
            const gap = await page.locator('.record-drop').evaluate(drop =>
              drop.querySelector('.record-caption')!.getBoundingClientRect().top -
              drop.querySelector('.record-disc')!.getBoundingClientRect().bottom)
            expect.soft(gap, label).toBeGreaterThanOrEqual(0)
          }
          if (!positions.has(width)) positions.set(width, layout.title)
          expect.soft(layout.title, label).toEqual(positions.get(width))
          expect.soft(layout.overflow, label).toBeLessThanOrEqual(0)
          if (width === 1024 || width === 1440) {
            const target = route === 'publish' ? '.sg-publish button[type=submit], .sg-publish section:last-child .fc-btn-primary'
              : route === 'studio' ? '.sg-dock .fc-btn-primary' : undefined
            if (target) await expect.soft(page.locator(target), label).toBeInViewport({ ratio: 1, timeout: 750 })
          }
        }
      }
    }
  } finally { await db.close() }
})
