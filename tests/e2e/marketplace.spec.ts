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
    const pager = page.getByRole('navigation', { name: 'Marketplace pagination' })
    await expect(cards).toHaveCount(12)
    await expect(pager).toContainText('1–12 of 83 stems')
    const firstTrack = cards.first()
    await firstTrack.getByRole('button', { name: /^Play / }).click()
    await expect(firstTrack.getByRole('button', { name: /^Pause / })).toBeVisible()
    await pager.getByRole('button', { name: 'Next page' }).click()
    await pager.getByRole('button', { name: 'Previous page' }).click()
    await expect(firstTrack.getByRole('button', { name: /^Play / })).toBeVisible()
    await expect(firstTrack.getByRole('slider')).toHaveCount(0)
    await pager.getByRole('button', { name: 'Next page' }).click()
    await expect(pager).toContainText('13–24 of 83 stems')
    await expect(cards).toHaveCount(12)
    await pager.getByRole('button', { name: 'Page 7' }).click()
    await expect(pager).toContainText('73–83 of 83 stems')
    await expect(pager.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await pager.getByLabel('Marketplace pagination page size').selectOption('36')
    await expect(cards).toHaveCount(36)
    await expect(pager).toContainText('1–36 of 83 stems')
    await pager.getByLabel('Marketplace pagination page size').selectOption('12')
    await expect(cards).toHaveCount(12)
    const packs = page.getByLabel('Musical pack')
    await packs.selectOption('Tape Room')
    await expect(cards).toHaveCount(3)
    await expect(pager).toHaveCount(0)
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
    await page.getByLabel('Currency').selectOption('XLM')
    await page.getByLabel('Max price (XLM)').fill('0.5')
    await expect(cards).toHaveCount(0)
    await page.getByLabel('Max price (XLM)').fill('2')
    await page.getByLabel('Gain and fades',{exact:true}).check()
    await expect(cards).toHaveCount(4)
    await page.getByLabel('Min BPM').press('Escape')
    await expect(button('Filters')).toBeFocused()
    await button('Clear filters').click()
    await expect(pager).toContainText('1–12 of 83 stems')
    await page.getByLabel('Marketplace pagination page size').selectOption('36')
    await page.getByLabel('Sort stems').selectOption('title')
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
    await expect(pager).toContainText('1–36 of 83 stems')
    const allTitles = await page.locator('.mp-card h3').allTextContents()
    expect(allTitles).toEqual([...allTitles].sort((a, b) => a.localeCompare(b)))
    await expect(seek).toHaveValue('0.1')

    // Verify list-view column alignment holds when preview-only rows omit "Add to Studio".
    await page.getByRole('button', { name: 'Toggle color theme' }).click()
    await page.getByRole('tab', { name: 'All stems' }).click()
    await page.getByLabel('Sort stems').selectOption('catalog')
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(cards.filter({ hasText: 'Holdback Motif' })).toBeVisible()
    const alignment = await page.locator('.mp-card').evaluateAll((els) =>
      els.slice(0, 5).map((el) => {
        const price = el.querySelector('.mp-card-price')!.getBoundingClientRect()
        const specs = el.querySelector('.mp-card-specs')!.getBoundingClientRect()
        const terms = el.querySelector('.mp-rights > summary')!.getBoundingClientRect()
        const fav = el.querySelector('.mp-favorite')!.getBoundingClientRect()
        const collect = el.querySelector('.mp-card-actions > .fc-btn:not(.mp-favorite):not(.mp-add-studio-btn)')!.getBoundingClientRect()
        return {
          title: el.querySelector('h3')?.textContent,
          priceRight: Math.round(price.right),
          specsLeft: Math.round(specs.left),
          termsLeft: Math.round(terms.left),
          termsRight: Math.round(terms.right),
          favLeft: Math.round(fav.left),
          collectLeft: Math.round(collect.left),
        }
      }),
    )
    for (const row of alignment) {
      expect(Math.abs(row.priceRight - alignment[0]!.priceRight), `${row.title} priceRight`).toBeLessThanOrEqual(1)
      expect(Math.abs(row.specsLeft - alignment[0]!.specsLeft), `${row.title} specsLeft`).toBeLessThanOrEqual(1)
      expect(Math.abs(row.termsLeft - alignment[0]!.termsLeft), `${row.title} termsLeft`).toBeLessThanOrEqual(1)
      expect(Math.abs(row.termsRight - alignment[0]!.termsRight), `${row.title} termsRight`).toBeLessThanOrEqual(1)
      expect(Math.abs(row.favLeft - alignment[0]!.favLeft), `${row.title} favLeft`).toBeLessThanOrEqual(1)
      expect(Math.abs(row.collectLeft - alignment[0]!.collectLeft), `${row.title} collectLeft`).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: info.outputPath('list-align-1440-dark.png') })
    const holdback = cards.filter({ hasText: 'Holdback Motif' })
    const closedTop = Math.round((await holdback.locator('.mp-card-head').boundingBox())!.y)
    await holdback.locator('.mp-rights > summary').click()
    const openTop = Math.round((await holdback.locator('.mp-card-head').boundingBox())!.y)
    expect(Math.abs(openTop - closedTop), 'Holdback Motif head stays top-anchored when Terms opens').toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath('list-align-1440-dark-open.png') })
    await holdback.locator('.mp-rights > summary').click()
    for (const width of [1280, 900, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: info.outputPath(`list-align-${width}-dark.png`) })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: 'Toggle color theme' }).click()
    await page.screenshot({ path: info.outputPath('list-align-1440-light.png') })
    await page.getByLabel('Sort stems').selectOption('title')

    // Save to Favorites and a named collection, then reload to verify persistence.
    await bassCard.getByRole('button', { name: 'Save bass to favorites', exact: true }).click()
    await expect(bassCard.getByRole('button', { name: 'Remove bass from favorites', exact: true })).toHaveAttribute(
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
    await expect(pager).toContainText('1–36 of 83 stems')
    await pager.getByLabel('Marketplace pagination page size').selectOption('12')
    await expect(pager).toContainText('1–12 of 83 stems')
    await pager.getByLabel('Marketplace pagination page size').selectOption('36')

    const add = bassCard.getByRole('button',{name:'Add to Studio'})
    await add.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.ar-record')).toHaveCount(1)
    await expect(dialog).toContainText('bass')
    await page.keyboard.press('Escape')
    await expect(add).toBeFocused()
    await add.click()
    await button('Add to mix').click()
    await expect(page.locator('.ar-channel')).toHaveCount(1)
    await expect(page.locator('.ar-channel')).toContainText('bass')
    await page.goto('http://localhost/#marketplace')
    await expect(bassCard.getByRole('button',{name:'In Studio'})).toBeVisible()
    await pager.getByLabel('Marketplace pagination page size').selectOption('12')
    await expect(pager).toContainText('1–12 of 83 stems')
    for (const width of [1440,390,320]) {
      await page.setViewportSize({ width, height: 860 })
      await page.screenshot({path:info.outputPath('catalog-'+width+'.png')})
      await pager.scrollIntoViewIfNeeded()
      await page.waitForTimeout(250)
      await page.screenshot({path:info.outputPath('pager-'+width+'-light.png')})
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await button('Toggle color theme').click()
    for (const width of [1440,320]) {
      await page.setViewportSize({ width, height: 860 })
      await pager.scrollIntoViewIfNeeded()
      await page.waitForTimeout(250)
      await page.screenshot({path:info.outputPath('pager-'+width+'-dark.png')})
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  } finally { await db.close() }
})
