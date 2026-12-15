import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { reviewPage, outcome } from './review-fixture'
import { offlineStudio, selectFiles } from './recut-fixture'
import { paidStudio } from './studio-fixture'

for (const colorScheme of ['light', 'dark'] as const)
  test('keyboard and 200% desktop reflow in ' + colorScheme, async ({ page }) => {
    test.setTimeout(60000)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 640, height: 400 })
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(640)
    await reviewPage(page)
    await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
    await outcome(page, 'a', 'Pass')
    await fits()
    await page.getByText('View detailed checks').press('Enter')
    await page.getByRole('tab', { name: 'Agreements' }).click()
    const key = page.getByRole('button', { name: 'Drums key' })
    await key.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(key).toBeFocused()
    const pdf = page.waitForEvent('download')
    await page.getByTestId('pdf-a').press('Enter')
    expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/)
    const contrast = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement)
      const luminance = (token: string) => {
        const hex = styles.getPropertyValue(token).trim()
        const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        return rgb.reduce(
          (sum, n, i) =>
            sum + [0.2126, 0.7152, 0.0722][i]! * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4),
          0.05,
        )
      }
      return ['--pass', '--fail', '--unknown', '--ink'].map((token) => {
        const ratio = luminance(token) / luminance('--bg-base')
        return Math.max(ratio, 1 / ratio)
      })
    })
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5)
    await offlineStudio(page)
    await selectFiles(page)
    await page.getByRole('button', { name: 'Verify original' }).press('Enter')
    await page.getByLabel('Move selection').press('ArrowRight')
    await expect(page.getByLabel('Start frame')).toHaveValue('1')
    await fits()
  })
test('timeline and signing confirmation return focus after Escape', async ({ page }) => {
  await paidStudio(page)
  const mute = page.getByRole('button', { name: 'Mute bass', exact: true })
  await mute.press('Space')
  await page.getByRole('button', { name: 'Unmute bass', exact: true }).press('Space')
  await page.getByLabel('Client brief JSON').setInputFiles('fixtures/briefs/a.json')
  const review = page.getByRole('button', { name: 'Review and sign' })
  await review.press('Enter')
  await expect(page.getByLabel('Editor passphrase')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(review).toBeFocused()
  await expect(page.getByText(/Signing cancelled/)).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const)
  test('keyboard recording recovery and playback in ' + colorScheme, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 640, height: 400 })
    await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#new')
    const name = page.getByLabel('Project name')
    await name.fill('Keyboard session')
    await name.press('Tab')
    await expect(page.getByRole('button', { name: 'Add recordings' })).toBeFocused()
    await page.keyboard.press('Enter')
    const drums = page.getByLabel('Drums WAV')
    await expect(drums).toBeFocused()
    await drums.setInputFiles('fixtures/audio/mix.wav')
    await expect(page.getByRole('alert')).toContainText('mono PCM16')
    for (const part of ['Drums', 'Bass', 'Keys']) {
      const input = page.getByLabel(part + ' WAV', { exact: true })
      await expect(input).toBeEnabled()
      await input.setInputFiles('fixtures/audio/' + part.toLowerCase() + '.wav')
    }
    await expect(page.getByRole('alert')).toHaveCount(0)
    const play = page.getByRole('button', { name: 'Play mix' })
    await expect(play).toBeEnabled()
    await play.press('Space')
    await page.getByRole('button', { name: 'Pause mix' }).press('Space')
    await expect(play).toBeFocused()
    const seek = page.getByRole('slider', { name: 'Seek mix' })
    await seek.press('Home')
    await seek.press('ArrowRight')
    await expect(seek).toHaveValue('1')
    const end = page.getByLabel('Drums trim end (seconds)')
    await end.fill('12')
    await end.press('Tab')
    await page.getByText('Advanced timing and levels').press('Enter')
    await expect(page.getByLabel('Drums out', { exact: true })).toHaveValue('576000')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(640)
  })

for (const colorScheme of ['light', 'dark'] as const)
  test('saved work, help and verifier reflow across release widths in ' + colorScheme, async ({ page }) => {
    test.setTimeout(90000)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const site = pathToFileURL('dist/product/studio/index.html').href
    const widths = [320, 375, 390, 768, 1024, 1440, 1920]
    async function inspect(screen: string) {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 760 })
        await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme)
        const overflow = await page.evaluate(() => {
          const root = document.documentElement
          const dialog = document.querySelector('dialog[open], [role=dialog]')
          return [root, ...(dialog ? [dialog] : [])].map((el) => el.scrollWidth - el.clientWidth)
        })
        expect(Math.max(...overflow), screen + ' at ' + width).toBeLessThanOrEqual(1)
        if (process.env.STEMPROOF_LAYOUT_CAPTURE)
          await page.screenshot({
            path: 'target/phase9-' + colorScheme + '-' + screen + '-' + width + '.png',
          })
      }
    }
    await page.goto(site + '#new')
    await page.getByLabel('Project name').fill('December launch')
    await expect(page.getByText('Saved on this device')).toBeVisible()
    await page.goto(site + '#projects')
    await expect(page.getByText('December launch')).toBeVisible()
    await inspect('projects')
    const help = page.getByRole('button', { name: 'Help', exact: true })
    await help.press('Enter')
    await expect(page.getByLabel('Search help')).toBeFocused()
    await inspect('help')
    await page.keyboard.press('Escape')
    await expect(help).toBeFocused()
    await reviewPage(page)
    await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
    await outcome(page, 'a', 'Pass')
    await page.getByTestId('status-a').scrollIntoViewIfNeeded()
    await inspect('verifier')
  })
