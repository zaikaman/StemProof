import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { arrangementSidecar, renderArrangement } from '@stemproof/generated/stemproof.js'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { expect, test } from './offline'
import { dashboardCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'
import { catalog, seedArrangementStems } from '../../apps/workspace-service/src/catalog'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment'

test('multitrack catalog keeps previews, local drafts and license costs distinct', async ({ page }, info) => {
  test.setTimeout(60000)
  const { app, db, sql, storage } = await dashboardCatalog()
  try {
    await seedArrangementStems(sql, storage)
    const multi = catalog(sql, storage, 'http://localhost', ARRANGEMENT)
    app.all('/api/v3/*', c => {
      const url = new URL(c.req.url)
      url.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
      return multi.fetch(new Request(url, c.req.raw))
    })
    await workspaceHost(page, app)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
    const dialog = page.getByRole('dialog').last()
    const check = async (name: string) => {
      for (const width of [1440, 320, 768, 390]) {
        await page.setViewportSize({width, height: 860})
        await page.evaluate(dark => {
          document.documentElement.classList.toggle('dark', dark)
          document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
        }, width === 320 || width === 1440)
        await page.evaluate(() => document.fonts.ready)
        const visible = await dialog.isVisible() ? dialog : page.getByRole('main')
        await visible.screenshot({path: info.outputPath(name + width + '.png'), animations: 'disabled'})
        expect(await visible.evaluate(el => Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth)),name).toBeLessThanOrEqual(0)
      }
    }

    await page.goto('http://localhost/#studio')
    await page.getByRole('link', {name:'Multitrack mix'}).click()
    await expect(button('Browse recordings')).toBeVisible()
    await check('start')
    await button('Testnet wallet').click()
    await expect(button('Disconnect')).toBeVisible()
    await button('Publish recording').click()
    for (const label of ['Artist', 'Price in Testnet XLM', 'End date (00:00 UTC)', 'Repeat or layer']) {
      await expect(dialog.getByLabel(label)).toHaveCSS('opacity','1')
    }
    await check('publish')
    await page.keyboard.press('Escape')
    await expect(button('Publish recording')).toBeFocused()
    await button('Browse recordings').click()
    await expect(button('Add preview').first()).toBeEnabled()
    await button(/^Play preview of /).first().click()
    await expect(button(/^Stop preview of /)).toBeVisible()
    await button(/^Stop preview of /).click()
    await dialog.locator('summary').first().click()
    await check('catalog')
    await dialog.locator('summary').first().click()
    for (let count=1; count<=3; count++) {
      await button('Add preview').first().click()
      await expect(button('In mix')).toHaveCount(count)
    }
    await button('Back to mix').click()
    await button('Repeat').click()
    await button('Layer').click()
    await expect(page.locator('.ar-channel')).toHaveCount(4)
    await page.setViewportSize({width:1440,height:860})
    const last = page.locator('.ar-clip').last()
    const bounds = (await last.boundingBox())!
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - bounds.width/3, y, {steps: 5})
    await page.mouse.up()
    await expect(last).toHaveAttribute('aria-pressed','true')
    await expect(page.getByLabel('Start (s)')).not.toHaveValue('15')
    await check('mix')
    const review = button('Review licenses · 6 XLM')
    await review.click()
    await expect(dialog.locator('.ar-record')).toHaveCount(3)
    await expect(dialog).toContainText('3 clips')
    await dialog.getByLabel('Client').fill('Northstar')
    await dialog.getByLabel('Campaign',{exact:true}).fill('Spring')
    const pay = button('License mix for 6 Testnet XLM')
    await expect(pay).toBeEnabled()
    await check('review')
    await expect(dialog).toContainText('Use this mix before')
    await dialog.getByLabel('Import brief').setInputFiles('fixtures/briefs/b.json')
    await expect(dialog).toContainText('outside the license period')
    await expect(pay).toBeDisabled()
    await button('Remove brief').click()
    await expect(pay).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(review).toBeFocused()
    await page.getByRole('link',{name:'Licensing studio'}).click()
    await page.getByRole('link',{name:'Multitrack mix'}).click()
    await expect(page.locator('.ar-channel')).toHaveCount(4)
    await page.getByLabel('Add WAV files').setInputFiles('fixtures/audio/drums.wav')
    await expect(page.locator('.ar-channel')).toHaveCount(5)
    await review.click()
    await expect(pay).toBeDisabled()
    await expect(dialog).toContainText('Remove local files')
    await page.keyboard.press('Escape')
    await page.goto('http://localhost/#dashboard')
    await button('Multitrack catalog').click()
    await expect(button('Multitrack catalog')).toHaveAttribute('aria-pressed','true')
    await check('dashboard')
    await page.getByRole('link',{name:'Publish recording'}).click()
    await expect(dialog.getByLabel('Artist')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.ar-channel')).toHaveCount(5)
  } finally { await db.close() }
})

test('offline review groups confirmed multitrack transfers independently of the brief', async ({ page }, info) => {
  const read = (name: string) => readFileSync('fixtures/receipts/arrangement/' + name)
  const manifest = JSON.parse(read('manifest.json').toString())
  const catalog: { audio: string }[] = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))
  const sources = await Promise.all(catalog.map(({ audio }) =>
    importRecording(new File([new Uint8Array(readFileSync('fixtures/' + audio))], audio))
  ))
  const { packed } = pack({ sources, tracks: [], clips: [] })
  const wav = renderArrangement(Buffer.from(manifest.edition.recipe, 'hex'), packed)
  const sidecar = arrangementSidecar(read('manifest.json'), packed, read('proof.json'))

  await page.setViewportSize({ width: 320, height: 830 })
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#verify')
  await page.getByLabel('Open campaign and recordings').setInputFiles([
    { name: 'master.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) },
    { name: 'master.stpf', mimeType: 'application/octet-stream', buffer: Buffer.from(sidecar) },
    { name: 'brief.json', mimeType: 'application/json', buffer: read('brief.json') },
    { name: 'policy.json', mimeType: 'application/json', buffer: read('policy.json') },
    { name: 'validators.toml', mimeType: 'text/plain', buffer: readFileSync('fixtures/trust/validators.toml') },
  ])
  const status = page.getByTestId('status-a')
  await expect(status).toContainText(/pass/i)
  const payments = page.getByRole('tab', { name: 'Payments' })
  await payments.click()
  const panel = page.locator('.payments-section')
  await expect(panel).toContainText('4 transfers · 3 wallets')
  await expect(panel).toContainText('2 XLM + 2 XLM')
  await panel.getByLabel('Check my public payout address').fill(manifest.purchase.items[0].payee)
  await expect(panel).toContainText('4 XLM transferred to this account')
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await panel.screenshot({ path: info.outputPath('payments320.png') })

  await page.getByTestId('brief').setInputFiles('fixtures/briefs/b.json')
  await expect(status).toContainText(/fail/i)
  await payments.click()
  await expect(panel).toContainText('8 XLM')
})
