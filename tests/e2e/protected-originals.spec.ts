import { pathToFileURL } from 'node:url'
import { withDeliveryReplay } from '../setup/deliveryReplay'
import { readFileSync } from 'node:fs'
import { test, expect } from './offline'

test('A paid mix waits for archive evidence and completes without another checkout or click', async ({ page }, info) => {
  test.setTimeout(60000)
  await withDeliveryReplay(page, info, async ({ allowOriginals, originals }) => {
    allowOriginals()
    const { ledger, txHash } = JSON.parse(readFileSync('fixtures/receipts/arrangement/attempt.json', 'utf8'))
    const requests: string[] = []
    await page.route('**/v1/receipts/**', route => {
      const [, profile, hash, bundle] = new URL(route.request().url()).pathname.split('/').slice(2)
      expect(hash).toBe(txHash)
      requests.push(bundle ?? route.request().method())
      if (bundle) return route.fulfill({ path: 'fixtures/receipts/arrangement/proof.json' })
      if (requests.length === 1) return route.fulfill({ status: 404 })
      const pending = requests.length === 2
      return route.fulfill({ status: pending ? 202 : 200, json: {
        profile, txHash, ledger, reason: null, retryAfterSeconds: pending ? 5 : null,
        state: pending ? 'waiting_archive' : 'available',
      } })
    })
    await page.goto('http://localhost/?pendingReceipt')
    // Replay loads WASM, the catalog and all historical previews before requesting evidence.
    await expect(page.getByRole('status')).toContainText('Delivery will continue automatically', { timeout: 15000 })
    const timer = page.getByRole('timer')
    await expect(timer).toHaveText(/Next check in 0:0[1-5]/)
    const initial = await timer.innerText()
    await expect(timer).not.toHaveText(initial)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('button', {name: 'Pause and return to mix'})).toBeEnabled()
    expect(originals.size).toBe(0)
    for (const width of [1440, 390, 768, 320]) {
      await page.setViewportSize({ width, height: 860 })
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), width === 1440 || width === 320)
      await page.screenshot({path:info.outputPath('waiting'+width+'.png'), fullPage:true, animations:'disabled'})
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    }
    // The retry delay, four original checks and lossless WASM render all run before this verdict.
    await expect(page.getByText(/Verified offline at ledger/)).toBeVisible({ timeout: 30000 })
    await expect(timer).toHaveCount(0)
    expect(requests).toEqual(['GET', 'PUT', 'GET', 'bundle'])
  })
})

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

test('Studio rejects substituted originals and its genuine WAV and evidence verify disconnected', async ({page}, info) => {
  test.setTimeout(60000)
  await withDeliveryReplay(page, info, async ({allowOriginals, originals, previews}) => {
    await page.goto('http://localhost/?studioDelivery')
    await expect(page.getByRole('alert')).toContainText(/does not match the license/, { timeout: 15000 })
    await expect(page.locator('.license-steps [aria-current]')).toContainText('Unlock and verify originals')
    await page.screenshot({path:info.outputPath('preparing.png'), fullPage:true, animations:'disabled'})
    await expect(page.locator('.ar-files')).toHaveCount(0)
    allowOriginals()
    originals.clear()
    await page.getByRole('button',{name:'Resume delivery'}).click()
    await expect(page.getByText(/Verified offline at ledger/)).toBeVisible()
    const share = page.getByText('Share a private client link')
    await expect(page.getByRole('button',{name:'Create licensed link'})).toBeHidden()
    for (const width of [1440, 390, 768, 320]) {
      await page.setViewportSize({width, height: 860})
      await page.evaluate(dark => {
        document.documentElement.classList.toggle('dark', dark)
        document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
      }, width === 320 || width === 1440)
      await page.screenshot({path:info.outputPath('download'+width+'.png'),fullPage:true, animations:'disabled'})
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    }
    await share.click()
    await expect(page.getByRole('button',{name:'Create licensed link'})).toBeDisabled()
    await page.getByLabel(/I authorize sharing/).check()
    await expect(page.getByRole('button',{name:'Create licensed link'})).toBeEnabled()
    for (const name of ['1 day', '3 days', '7 days', 'Create licensed link']) {
      const button = page.getByRole('button',{name, exact: true})
      expect(await button.evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(38)
    }
    await page.screenshot({path:info.outputPath('share320.png'),fullPage:true, animations:'disabled'})
    await share.click()
    expect(originals.size).toBe(4)
    expect(originals).toEqual(previews)
    const download = async (label: RegExp, name: string) => {
      const event = page.waitForEvent('download')
      await page.locator('.ar-files').getByRole('button',{name:label}).click()
      return { name, mimeType: 'application/octet-stream', buffer: readFileSync(await (await event).path()) }
    }
    const wav = await download(/^master\.wav/, 'master.wav')
    const backup = await download(/^master\.stpf/, 'master.stpf')
    const fixture = (name:string) => ({name, mimeType:'application/octet-stream',
      buffer:readFileSync('fixtures/'+(name==='validators.toml'?'trust/':'receipts/arrangement/')+name)})
    await page.goto(pathToFileURL('dist/verifier.html').href+'#verify')
    await page.getByLabel('Open campaign and recordings').setInputFiles([
      wav, backup, fixture('brief.json'), fixture('policy.json'), fixture('validators.toml')
    ])
    await expect(page.getByTestId('status-a')).toContainText(/pass/i)
    await page.getByRole('tab',{name:'Payments'}).click()
    await expect(page.locator('.payments-section')).toContainText('4 transfers · 3 wallets')
  })
})
