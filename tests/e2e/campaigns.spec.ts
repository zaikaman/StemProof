import { test, expect } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('campaign plans persist and carry the brief into Studio', async ({ page }, info) => {
  test.setTimeout(90000)
  const { db, app } = await studioCatalog()
  try {
    await workspaceHost(page, app)
    await page.goto('http://localhost/#campaigns')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('New campaign').click()
    await page.getByLabel('Client', { exact: true }).fill('Northstar')
    await page.getByLabel('Campaign name').fill('Summer Launch 2027')
    await page.getByLabel('Intended use (UTC)').fill('2027-06-01T12:00')
    await page.getByLabel('Music budget (XLM)').fill('40.00000001')
    await page.getByLabel('Client requirements').fill('Supply the approved cut and audio evidence.')
    await button('Save campaign').click()
    await expect(page.getByText(/seven decimal/)).toBeVisible()
    await page.getByLabel('Music budget (XLM)').fill('40')
    await button('Save campaign').click()
    await button('New mix').waitFor()
    await page.reload()
    await expect(page.getByText(/Supply the approved/)).toBeVisible()
    await button('New mix').click()
    await page.getByLabel('Deliverable name').fill('30s Brand Film')
    await button('Create in Studio').click()
    await page.locator('.arrange').first().waitFor()
    await page.goto('http://localhost/#campaigns')
    await page.locator('.cp-link').first().click()
    await expect(page.locator('.cp-row').getByText('30s Brand Film')).toBeVisible()
    await page.getByRole('tab', { name: 'Overview' }).press('ArrowRight')
    await expect(page.getByRole('heading', { name: 'Contributor payments' })).toBeVisible()
    for (const name of ['Deliverables', 'Reviews', 'Rights', 'Activity', 'Overview'])
      await page.getByRole('tab', { name, exact: true }).click()
    for (const width of [1440, 901, 390, 320]) {
      await page.setViewportSize({ width, height: 920 })
      for (const theme of ['light', 'dark']) {
        if ((await page.locator('html.dark').count()) !== Number(theme === 'dark'))
          await button('Toggle color theme').click()
        await expect
          .poll(() => page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth))
          .toBeLessThanOrEqual(0)
        await page.screenshot({ path: info.outputPath(width + theme + '.png') })
      }
    }
    await button('Edit plan').click()
    await page.screenshot({ path: info.outputPath('edit.png'), fullPage: true })
    await page.getByLabel('Music budget (XLM)').fill('35')
    await button('Save campaign').click()
    await expect(page.getByText(/35 XLM/)).toBeVisible()
    await page.getByRole('link', { name: 'All campaigns' }).click()
    await button('New campaign').click()
    await page.getByLabel('Import a client brief').setInputFiles('fixtures/briefs/b.json')
    await expect(page.getByText(/Northstar Winter/)).toBeVisible()
    await button('Save campaign').click()
    await page.getByRole('tab', { name: 'Rights' }).click()
    await expect(page.locator('#campaign-panel')).toContainText('0d5510a59950')
    await page.setViewportSize({ width: 1440, height: 920 })
    await button('Testnet wallet').click()
    await button('Disconnect').waitFor()
    if (await button('Copy guest plan').isVisible()) await button('Copy guest plan').click()
    await page.getByRole('tab', { name: 'Reviews' }).click()
    await button('Refresh reviews').click()
    await expect(page.getByText('0 matching review links')).toBeVisible()
    await page.getByRole('link', { name: 'All campaigns' }).click()
    await expect(page.locator('.cp-campaign-row')).toHaveCount(2)
    for (const [width, theme] of [[1440, 'dark'], [1440, 'light'], [390, 'light']] as const) {
      await page.setViewportSize({ width, height: 920 })
      if ((await page.locator('html.dark').count()) !== Number(theme === 'dark'))
        await button('Toggle color theme').click()
      await expect
        .poll(() => page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth))
        .toBeLessThanOrEqual(0)
      await page.screenshot({ path: info.outputPath(`directory-${width}${theme}.png`) })
    }
  } finally {
    await db.close()
  }
})
