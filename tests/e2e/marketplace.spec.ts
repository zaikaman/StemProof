import { test, expect } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('Marketplace filters, auditions and saves Studio recordings across project changes', async ({page},info) => {
  test.setTimeout(60000)
  const {app,db} = await studioCatalog()
  try {
    await workspaceHost(page,app)
    await page.goto('http://localhost/#marketplace')
    const button = (name:string) => page.getByRole('button',{name,exact:true})
    const cards = page.locator('.mp-card')
    await expect(cards).toHaveCount(36)
    const packs = page.getByLabel('Musical pack')
    await packs.selectOption('Tape Room')
    await expect(cards).toHaveCount(3)
    await expect(cards.first()).toContainText('Project-controlled demo')
    await cards.first().locator('.mp-artist-link').click()
    await expect(page.getByRole('dialog')).toContainText('Project-controlled StemProof Testnet demo')
    await page.keyboard.press('Escape')
    await expect(cards.first().locator('.mp-artist-link')).toBeFocused()
    await packs.selectOption('First Session')
    await button('Stereo').click()
    await expect(cards).toHaveCount(1)
    await button('All').click()
    await button('Filters').click()
    await page.getByLabel('Max price (XLM)').fill('0.5')
    await expect(cards).toHaveCount(0)
    await page.getByLabel('Max price (XLM)').fill('2')
    await page.getByLabel('Gain and fades',{exact:true}).check()
    await expect(cards).toHaveCount(4)
    await page.getByLabel('Min BPM').press('Escape')
    await expect(button('Filters')).toBeFocused()
    await button('Clear filters').click()
    const bassCard = cards.filter({ has: page.getByRole('heading', {name:'bass', exact:true}) })
    await bassCard.getByRole('button', { name: 'Play bass' }).click()
    await expect(bassCard.getByRole('button', { name: 'Pause bass' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await bassCard.getByRole('button', { name: 'Pause bass' }).click()
    await expect(bassCard.getByRole('button', { name: 'Play bass' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    const seek = bassCard.getByRole('slider', { name: 'Seek bass' })
    await seek.press('Home')
    await seek.press('ArrowRight')
    await expect(seek).toHaveValue('0.1')
    await page.getByRole('button', { name: 'List', exact: true }).click()
    await page.getByLabel('Sort stems').selectOption('title')
    const titles = await page.locator('.mp-card h3').allTextContents()
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    await expect(seek).toHaveValue('0.1')

    // Save to Favorites and a named collection, then reload to verify persistence.
    await bassCard.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(bassCard.getByRole('button', { name: 'Saved', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await bassCard.getByRole('button', { name: 'Collect', exact: true }).click()
    const collectDialog = page.getByRole('dialog')
    await collectDialog.getByLabel('New collection for bass').fill('Spring Campaign')
    await collectDialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(collectDialog.getByText('Spring Campaign (1)')).toBeVisible()
    await collectDialog.getByRole('button', { name: 'Close' }).click()

    await page.reload()
    await expect(page.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Covers', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Favorites (1)' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Collections (1)' })).toBeVisible()
    await page.getByRole('tab', { name: 'Favorites (1)' }).click()
    await expect(page.getByRole('heading', { name: 'bass' })).toBeVisible()
    await page.getByRole('tab', { name: 'Collections (1)' }).click()
    await expect(page.getByRole('button', { name: 'Spring Campaign (1)' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'bass' })).toBeVisible()
    await page.getByRole('tab', { name: 'All stems' }).click()

    const add = bassCard.getByRole('button',{name:'Add to Studio'})
    await add.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.ar-record')).toHaveCount(1)
    await expect(dialog).toContainText('bass')
    await page.keyboard.press('Escape')
    await expect(add).toBeFocused()
    await add.click()
    await button('Add to project').click()
    await expect(button('In mix')).toBeVisible()
    await button('Open project').click()
    await expect(page.locator('.ar-channel')).toHaveCount(1)
    await expect(page.locator('.ar-channel')).toContainText('bass')
    await page.goto('http://localhost/#marketplace')
    await expect(bassCard.getByRole('button',{name:'In Studio'})).toBeVisible()
    for (const width of [1440,390,320]) {
      await page.setViewportSize({ width, height: 860 })
      await page.screenshot({path:info.outputPath('catalog-'+width+'.png')})
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  } finally { await db.close() }
})
