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
