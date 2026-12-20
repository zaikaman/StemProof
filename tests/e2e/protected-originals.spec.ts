import { withDeliveryReplay } from '../setup/deliveryReplay'
import { readFileSync } from 'node:fs'
import { test, expect } from './offline'

test('Studio auditions previews and only signs the exact historical edition after all originals verify', async ({ page }, info) => {
  test.setTimeout(90000)
  await withDeliveryReplay(page, info, async ({ originals, previews, allowOriginals }) => {
    await page.goto('http://localhost/')
    await expect(page.getByRole('alert')).toContainText('fingerprint')
    await expect(page.getByText('Sign & download private licensed WAV')).toHaveCount(0)
    allowOriginals()
    originals.clear()
    await page.getByText('Retry verification').click()
    await expect(page.getByText('Verified Lossless Master')).toBeVisible()
    expect(originals).toEqual(previews)
    const download = page.waitForEvent('download')
    await page.getByText('Sign & download private licensed WAV').click()
    expect(readFileSync(await (await download).path()).equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
  })
})
