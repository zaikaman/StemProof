import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { withDeliveryReplay } from '../setup/deliveryReplay'

const site = pathToFileURL('dist/product/studio/index.html').href

test('Library counts one license across a confirmed purchase, a pending order and a failed order', async ({ page }, info) => {
  await withDeliveryReplay(page, info, async () => {
    await page.goto('http://localhost/?mixedHistory#library')
    const group = (name: string) => page.getByRole('region', { name, exact: true })
    await expect(group('Licensed')).toContainText('Delivery ready')
    await expect(group('Licensed')).toContainText(/Active · |Expiring soon · |Expired/)
    await expect(group('Licensed').getByRole('button', { name: 'New campaign' })).toBeVisible()
    await expect(group('Licensed').getByRole('button', { name: 'Open delivery' })).toBeVisible()
    await expect(group('Licensed').getByRole('button', { name: 'Resume delivery' })).toHaveCount(0)
    await expect(group('Processing')).toContainText('Check payment status')
    await expect(group('Processing').getByRole('button', { name: 'Resume delivery' })).toBeVisible()
    await expect(group('Unsuccessful')).toContainText('Payment failed')
    const total = page.locator('.library-tools [role="status"]')
    await expect(total).toHaveText('1 license')
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      for (const theme of ['light', 'dark']) {
        await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
        await page.screenshot({ path: info.outputPath('history-' + width + '-' + theme + '.png'),
          animations: 'disabled', fullPage: true })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      }
    }
    const search = page.getByLabel('Search licenses')
    await search.fill('drums')
    await expect(total).toHaveText('1 of 1 license')
    await expect(group('Licensed')).toBeVisible()
    await expect(group('Processing')).toHaveCount(0)
    await expect(group('Unsuccessful')).toHaveCount(0)
    await search.fill('failed')
    await expect(total).toHaveText('0 of 1 license')
    await expect(group('Unsuccessful')).toBeVisible()
    await expect(group('Processing')).toHaveCount(0)
    await search.fill('no matching order')
    await expect(page.getByText('No orders match your search.')).toBeVisible()
    await search.press('Tab')
    await page.keyboard.press('Enter')
    await expect(total).toHaveText('1 license')
  })
})

test('Studio archives and restores the same local project with its edits', async ({ page }) => {
  await page.goto(site + '#studio')
  await page.getByLabel('Add WAV files').setInputFiles('fixtures/audio/drums.wav')
  await page.getByRole('button', {name:'Repeat'}).click()
  await page.getByRole('button', {name:'Mix projects'}).click()
  await page.getByLabel('Project name').fill('First campaign')
  await page.getByRole('button', {name:'New mix'}).click()
  await page.goto(site + '#projects')
  const row = page.locator('.mix-entry').filter({hasText:'First campaign'})
  const href = await row.getAttribute('href')
  await page.getByRole('button',{name:'Archive First campaign'}).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button',{name:/^Archived /}).click()
  await page.getByRole('button',{name:'Restore First campaign'}).click()
  await page.getByRole('button',{name:/^Active /}).click()
  await expect(row).toHaveAttribute('href',href!)
  await row.click()
  await expect(page.locator('.ar-clip')).toHaveCount(2)
})
