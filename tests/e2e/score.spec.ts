import { expect, test } from './offline'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'

// Local four-second VP9/Opus MP4 with a color change at two seconds.
test('score a local picture and render only the music offline', async ({ page }, info) => {
  test.setTimeout(60_000)
  await page.goto(pathToFileURL('dist/studio-offline.html').href)
  const menu = page.getByRole('button', { name: 'Toggle menu' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: 'Studio', exact: true }).click()
  const files = page.getByLabel('Add WAV files')
  await files.setInputFiles('tests/e2e/picture.mp4')
  const video = page.locator('.picture video')
  await expect(video).toBeVisible()
  await expect.poll(() => page.locator('.picture-strip canvas').evaluate((el: HTMLCanvasElement) =>
    el.getContext('2d')!.getImageData(el.width - 140, 10, 1, 1).data[0]), { timeout: 15_000 }).toBeGreaterThan(200)
  await page.locator('.picture-strip').click()
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(2,1)
  await page.getByLabel('Marker name').fill('Product reveal')
  await page.getByText('+ Scene').click()
  await files.setInputFiles('fixtures/audio/drums.wav')
  await page.getByText('Snap clip').click()
  await expect(page.locator('.ar-channel').getByLabel('Start (s)', {exact:true})).toHaveValue(/^2|1\.99/)
  await page.getByLabel('Original soundtrack volume').press('Home')
  await expect(video).toHaveJSProperty('volume', 0)
  await page.getByLabel('Original soundtrack volume').press('End')
  await page.getByText('Mute original').click()
  await expect(video).toHaveJSProperty('muted', true)
  await page.getByRole('button',{ name:'Play mix' }).click()
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(2.2)
  await page.getByRole('button',{ name:'Pause preview' }).click()
  await expect(video).toHaveJSProperty('paused', true)
  await page.getByText('+ Beat').click()
  await page.getByText('Voiceover ducking').click()
  await page.locator('.picture').getByLabel('Start (s)').fill('2.5')
  await page.getByLabel('End (s)').fill('3.5')
  for (const width of [1440, 760, 390, 320]) {
    await page.setViewportSize({width,height:1000})
    await page.emulateMedia({ colorScheme: width === 390 || width === 760 ? 'light' : 'dark', reducedMotion:'reduce' })
    const toggle = page.getByRole('button', { name: 'Toggle color theme' })
    if (await toggle.isVisible() && await page.locator('html.dark').count() !== Number(width === 1440 || width === 320))
      await toggle.click()
    await expect.poll(() => page.locator('.picture').evaluate(el => el.scrollWidth-el.clientWidth)).toBe(0)
    await page.locator('.ar-board').screenshot({path:info.outputPath(width+'.png')})
  }
  await page.getByText('Apply ducking').press('Enter')
  await expect(page.locator('.ar-clip')).toHaveCount(3)
  const saved = page.waitForEvent('download')
  await page.getByText('Export cue sheet').click()
  const sheet = JSON.parse(readFileSync(await (await saved).path(), 'utf8'))
  expect(sheet.cues).toHaveLength(3)
  expect(sheet.markers.map((m:{kind:string}) => m.kind)).toEqual(['Scene','Beat'])
  expect(sheet.purchase).toBeNull()
  await page.getByText('Render draft').click()
  const draft = page.waitForEvent('download')
  await page.getByText('Download draft WAV').click()
  const wav = readFileSync(await (await draft).path())
  const data = wav.indexOf('data') + 8
  expect(wav.subarray(data, data + 48000 * 4).every(byte => byte === 0)).toBe(true)
  await files.setInputFiles({ name:'broken.mp4', mimeType:'video/mp4', buffer:Buffer.from('invalid') })
  await expect(page.getByText(/Could not open the video/)).toBeVisible()
  await expect(video).toBeVisible()
  await page.getByText('Remove video').click()
  await expect(video).toHaveCount(0)
})

test('keep local picture through catalog audition and payout review', async ({ page }, info) => {
  // Includes catalog setup, video playback and six instrumented layout captures.
  test.setTimeout(90_000)
  const { studioCatalog } = await import('../setup/dashboard')
  const { workspaceHost } = await import('../setup/workspaceHost')
  const { app, db } = await studioCatalog()
  try {
    await workspaceHost(page, app)
    await page.goto('http://localhost/#studio')
    const board = page.locator('.arrange')
    await expect(page.getByLabel('Add WAV files')).toBeEnabled()
    const dataTransfer = await page.evaluateHandle(bytes => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(bytes)], 'Local commercial reference for the product reveal.mp4', { type: 'video/mp4' }))
      return dt
    }, [...readFileSync('tests/e2e/picture.mp4')])
    await board.dispatchEvent('drop', { dataTransfer })
    await dataTransfer.dispose()
    await expect(board.locator('video')).toBeVisible()
    await page.getByRole('button', { name:'Browse recordings' }).click()
    await page.getByLabel('Musical pack').selectOption('First Session')
    for (let i=1; i<=3; i++) {
      await page.getByRole('button', { name:'Add to mix', exact:true }).first().click()
      await expect(page.getByRole('button', { name:'In mix', exact:true })).toHaveCount(i)
    }
    await page.getByRole('button', { name:'Back to mix' }).click()
    await page.getByRole('button', { name:'Play mix' }).click()
    await expect(board.locator('video')).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name:'Pause preview' }).click()
    await page.getByText('+ Scene').click()
    for (const width of [1440,390,320]) {
      await page.setViewportSize({width,height:900})
      for (const dark of [true,false]) {
        if (await page.locator('html.dark').count() !== Number(dark))
          await page.getByRole('button', {name:'Toggle color theme'}).click()
        await expect(page.locator('html.dark')).toHaveCount(Number(dark))
        await expect.poll(() => board.evaluate(el => el.scrollWidth-el.clientWidth)).toBe(0)
        await board.screenshot({path:info.outputPath('catalog-'+width+'-'+dark+'.png')})
      }
    }
    await page.getByRole('button', { name:'Review licenses · 6 XLM' }).click()
    await expect(page.getByRole('heading', { name:'Musician payouts' })).toBeVisible()
    await page.getByRole('button', { name:'Back to mix' }).click()
    await expect(board.locator('video')).toBeVisible()
    await expect(page.getByLabel('Delete marker Scene')).toBeVisible()
  } finally { await db.close() }
})
