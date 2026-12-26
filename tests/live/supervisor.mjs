// Explicit live gateway rehearsal. Only run against a disposable loopback workspace.
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

if (!process.argv.includes('--live'))
  throw Error('Pass --live to consume provider calls and use a fresh Testnet wallet.')
const origin = new URL(process.argv[2])
if (!['127.0.0.1', 'localhost'].includes(origin.hostname) || origin.protocol !== 'http:')
  throw Error('Loopback only.')
const shots = 'target/supervisor-review'
await mkdir(shots, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(55000)
  const region = page.getByRole('region', { name: 'Supervisor' })
  const click = (name) => region.getByRole('button', { name, exact: true }).click()
  const wait = async () => {
    await expect(region.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0, { timeout: 55000 })
    if (await region.getByRole('alert').count()) throw Error(await region.getByRole('alert').first().innerText())
  }
  let media = 0
  page.on('request', (req) => {
    if (req.url().endsWith('/supervisor/media')) media++
  })
  await page.goto(origin.origin + '/#marketplace')
  await page.getByRole('link', { name: 'Supervisor', exact: true }).click()
  await region
    .locator('textarea')
    .fill(
      '30-second energetic ad, 110–130 BPM, at most 12 test XLM, with drums at the 18-second reveal and permission to trim, repeat, fade and recut.',
    )
  await click('Send message')
  await wait()
  await expect(region).toContainText('18–30 s')
  const play = async () => {
    const player = region.locator('audio')
    await player.evaluate((el) => el.play())
    await expect.poll(() => player.evaluate((el) => el.currentTime)).toBeGreaterThan(0.15)
    await player.evaluate((el) => el.pause())
  }
  await play()
  for (const width of [1440, 901, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 960 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await region.screenshot({ path: shots + '/guest-' + width + '.png' })
  }
  await page.setViewportSize({ width: 1440, height: 960 })
  await region.getByText(/Edit constraints/).click()
  const budget = region.getByLabel('Max test XLM')
  const maximum = await budget.inputValue()
  await budget.fill('0')
  await click('Check catalog again')
  await expect(region.getByRole('alert')).toContainText(/budget/)
  await budget.fill(maximum)
  await click('Check catalog again')
  await wait()
  await region.getByText(/Edit constraints/).click()
  const tracks = region.locator('.sv-track strong')
  const before = await tracks.allTextContents()
  await region
    .getByRole('button', { name: /Replace recording/ })
    .first()
    .click()
  await wait()
  const swapped = await tracks.allTextContents()
  expect(swapped[0]).not.toBe(before[0])
  expect(swapped.slice(1)).toEqual(before.slice(1))
  await play()
  await click('Build this mix')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 12000 })
  console.log('Guest preview, replacement and draft passed')
  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).first().click()
  await page.getByText('Copy to account', { exact: true }).click()
  await page.getByRole('link', { name: 'Supervisor', exact: true }).click()
  await click('Match local audio')
  const matcher = page.getByRole('dialog', { name: 'Match local audio' })
  await matcher.locator('input[type=file]').first().setInputFiles('fixtures/audio/drums.wav')
  for (const phase of ['cold', 'warm']) {
    const started = performance.now()
    await matcher.getByRole('button', { name: 'Match on device' }).click()
    await matcher.getByText(/Similarity ready/).waitFor()
    console.log(phase, 'local match ms', Math.round(performance.now() - started))
  }
  await matcher.getByRole('button', {name: 'Close'}).click()
  await click('Edit current mix')
  const prompt = region.locator('textarea:visible')
  await prompt.fill('Set clip 1 track level to 55 percent of unity.')
  await click('Send clip details and preview')
  await wait()
  await play()
  await click('Current')
  await play()
  await click('Apply edit')
  await wait()
  const count = () =>
    page
      .locator('main')
      .innerText()
      .then((text) => text.match(/(\d+) clips/)?.[1])
  const original = await count()
  const mode = region.getByLabel('Agent applies edits immediately')
  await mode.check()
  await prompt.fill('Lower the voiceover bed from 3 to 7 seconds to 40 percent of its current level.')
  await click('Send clip details and apply')
  try {
    await wait()
  } catch (error) {
    if (!/timed out/.test(error.message)) throw error
    expect(await count()).toEqual(original)
    console.log('Agent deadline preserved draft. Retrying once.')
    await click('Send clip details and apply')
    await wait()
  }
  await expect.poll(count).not.toEqual(original)
  await region.getByRole('link', { name: /Studio ·/ }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(count).toEqual(original)
  await page.getByRole('link', { name: 'Supervisor', exact: true }).click()
  await click('Edit current mix')
  await expect(mode).not.toBeChecked()
  console.log('Wallet, local match, comparison, Agent and Undo passed')
  await prompt.fill('Create a six-second bumper edition starting at zero seconds.')
  await click('Send clip details and preview')
  await wait()
  await expect(region).toContainText('6 s · Draft only')
  await click('Discard')
  await region.getByText('Mix critique and PDF notes').click()
  await click('Measure preview')
  await click('Send shown text for suggestions')
  await region
    .getByText(/RMS \/ peak/)
    .first()
    .waitFor()
  await region.locator('.sv-media p strong').first().waitFor()
  await click('Remove text')
  const doc = await browser.newPage()
  await doc.setContent('<p>Campaign LARCH 726. Budget 19 XLM. Reveal at 11 seconds. Energetic percussion.</p>')
  const pdf = await doc.pdf()
  await region
    .locator('input[accept="application/pdf"]')
    .setInputFiles({ name: 'brief.pdf', mimeType: 'application/pdf', buffer: pdf })
  await region
    .getByText(/Page 1.*LARCH/)
    .first()
    .waitFor()
  await click('Send shown text for suggestions')
  await region.locator('.sv-media p strong').first().waitFor()
  await click('Remove text')
  await page.locator('input[accept*=".mp4"]').setInputFiles('tests/e2e/picture.mp4')
  await region.getByText('Picture cues and artwork').click()
  await region.getByText(/picture\.mp4/).waitFor()
  expect(media).toBe(0)
  await region.getByRole('checkbox', { name: /If video analysis fails/ }).check()
  await click('Send MP4 including soundtrack')
  const split = region.getByRole('spinbutton', { name: /left/i }).first()
  await expect(split).toHaveValue('2', { timeout: 100000 })
  await click('Add reviewed markers')
  const videoCalls = media
  expect([1, 2]).toContain(videoCalls)
  await expect(region).toContainText('Existing markers kept')
  await doc.setContent(
    '<div style="background:green;padding:30px"><div style="width:60px;height:60px;background:yellow"></div><div style="width:60px;height:60px;background:blue"></div></div>',
  )
  const png = await doc.screenshot()
  await region
    .locator('input[accept="image/jpeg,image/png"]')
    .setInputFiles({ name: 'brand.png', mimeType: 'image/png', buffer: png })
  expect(media).toBe(videoCalls)
  await click('Send resized artwork')
  await region
    .getByText(/Visual suggestions/)
    .first()
    .waitFor()
  expect(media).toBe(videoCalls + 1)
  await click('Remove artwork')
  console.log('Edition, measured critique, PDF, picture and artwork passed')
} finally {
  await browser.close()
}
