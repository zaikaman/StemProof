import { expect, test } from './offline'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

test('private project survives reload, undo, playback, backup and damaged import', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(pathToFileURL(resolve('dist/studio-offline.html')).href)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const open = () => page.getByRole('main').getByRole('button', { name: 'Multitrack mix' }).click()
  await open()
  await page.locator('.arrange input[type=file]').setInputFiles('fixtures/audio/drums.wav')
  await button('Repeat').click()
  await expect(page.locator('.ar-clip')).toHaveCount(2)
  await button('Undo').click()
  await expect(page.locator('.ar-clip')).toHaveCount(1)
  await button('Redo').click()
  await expect(page.locator('.ar-clip')).toHaveCount(2)
  await page.locator('.ar-fades summary').click()
  await page.getByLabel('Fade in seconds').fill('0.25')
  await page.getByLabel('Fade out seconds').fill('2')
  await page.getByLabel('Fade out seconds').blur()
  await expect(page.locator('.ar-fades summary')).toContainText('0.25 s in · 2 s out')
  if (await page.evaluate(() => typeof AudioContext !== 'undefined')) {
    await button('Play mix').click()
    const clock = page.getByLabel('Playhead', { exact: true })
    await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0.15)
    await page.getByLabel('Pan', { exact: false }).first().press('End')
    await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0.35)
    await button('Pause preview').click()
  } else {
    await expect(page.getByText(/Live monitoring is unavailable/)).toBeVisible()
    await button('Render draft').click()
    await expect(page.getByText('Download WAV')).toBeVisible()
  }
  await button('Mix projects').click()
  await page.getByLabel('Project name').fill('Northstar · alternate take')
  await button('Save version').click()
  await expect(page.getByText('Version history')).toBeVisible()
  await page.screenshot({ path: info.outputPath('projects390.png') })
  const pending = page.waitForEvent('download')
  await button('Download project').click()
  const file = info.outputPath('test.spmix')
  await (await pending).saveAs(file)
  await page.keyboard.press('Escape')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.reload()
  await open()
  await expect(page.locator('.ar-clip')).toHaveCount(2)
  await expect(page.locator('.ar-history')).toContainText('Northstar')
  await expect(page.locator('.ar-fades summary')).toContainText('0.25 s in · 2 s out')
  await button('Mix projects').click()
  await button('New mix').click()
  await expect(page.locator('.ar-clip')).toHaveCount(0)
  await button('Mix projects').click()
  const picker = page.getByLabel('Open project file')
  await picker.setInputFiles(file)
  await expect(page.locator('.ar-fades summary')).toContainText('0.25 s in · 2 s out')
  await expect(page.locator('.ar-clip')).toHaveCount(2)
  await button('Mix projects').click()
  await picker.setInputFiles({
    name: 'bad.spmix',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('broken'),
  })
  await expect(page.getByText(/Cannot read this project/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.ar-clip')).toHaveCount(2)
})

test('batch checks reverse eligibility with independent brief offline', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
  const open = page.getByLabel('Open campaign and recordings')
  await open.setInputFiles([
    'fixtures/briefs/a.json',
    'fixtures/trust/policy.json',
    'fixtures/trust/validators.toml',
  ])
  const batch = page.locator('.batch-check')
  await batch.locator('summary').click()
  await batch
    .getByLabel('Choose files')
    .setInputFiles(['fixtures/masters/a.wav', 'fixtures/masters/b.wav', 'fixtures/masters/stripped.wav'])
  await expect(batch).toContainText('3 of 3 checked · 1 eligible')
  await expect(batch.locator('article').first()).toContainText('Eligible for this brief')
  await page.screenshot({ path: info.outputPath('batch390.png') })
  await open.setInputFiles('fixtures/briefs/b.json')
  await expect(batch.locator('article').nth(1)).toContainText('Eligible for this brief')
  await expect(batch.locator('article').first()).toContainText('Wrong campaign')
})
