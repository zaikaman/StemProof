import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { orderDigest } from '@stemproof/generated/stemproof.js'
import { test, expect } from './offline'
import { checkConsole, checkWorkspaceLayout } from '../setup/workspaceLayout'
import { withDeliveryReplay } from '../setup/deliveryReplay'

test('a private client compares, comments, approves and verifies before revocation', async ({ page, browser }, info) => {
  test.setTimeout(90000)
  await withDeliveryReplay(page, info, async ({ app, sql }) => {
    page.setDefaultTimeout(10000)
    const account = page.waitForRequest(r => r.url().includes('/orders?payer='))
    await page.goto('http://localhost/#projects')
    const wallet = new URL((await account).url()).searchParams.get('payer')!
    // Mirror the historical order under the disposable signer in this isolated database only.
    const { purchase, transactionHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
    const digest = Buffer.from(orderDigest(Buffer.from(JSON.stringify(purchase)))).toString('hex')
    const { ledger } = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${purchase.orderId},${wallet},${digest},${transactionHash},${ledger},'{}',
      ${purchase.items.reduce((sum: number, i: { price: string }) => sum + Number(i.price), 0)},'')`
    await page.getByRole('button', { name: 'Close projects' }).click()
    const share = page.getByRole('button', { name: 'Share review' })
    await share.click()
    const dialog = page.getByRole('dialog')
    await dialog.screenshot({ path: info.outputPath('producer.png') })
    await dialog.getByLabel('Licensed delivery').selectOption({ index: 1 })
    await dialog.getByLabel('Signed WAV').setInputFiles('fixtures/masters/a.wav')
    await dialog.getByText('Create link').click()
    const link = await dialog.getByLabel('Private link').inputValue({ timeout: 20000 })
    expect(link).toMatch(/^http:\/\/localhost\/#review\/[\w-]{43}$/)
    const client = await browser.newPage()
    client.setDefaultTimeout(10000)
    try {
      const root = resolve('dist/product/studio')
      await client.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url())
        if (url.origin !== 'http://localhost') return route.abort()
        if (url.pathname.startsWith('/api/')) {
          const response = await app.request(req.url(), { method: req.method(), body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null })
          return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        }
        const path = resolve(root, url.pathname.slice(1) || 'index.html')
        if (!path.startsWith(root + sep)) return route.abort()
        return route.fulfill({ path })
      })
      await client.goto(link)
      const button = (name: string) => client.getByRole('button', { name, exact: true })
      await button('Play').waitFor()
      await checkWorkspaceLayout(client, info, 'review')
      await checkConsole(client, info, 'client')
      await button('Play').press('Enter')
      await button('Pause').press('Space')
      await client.getByRole('button', { name: /Full mix/ }).click()
      await button('Play').click()
      await button('Pause').click()
      const seek = client.getByLabel('Playback position')
      await seek.press('Home')
      for (let i = 0; i < 4; i++) await seek.press('ArrowRight')
      await client.getByLabel('Your name').fill('Alex')
      await client.getByLabel('Comment').fill('Keep this transition')
      await button('Post at 0:04').click()
      await expect(client.getByText('Keep this transition')).toBeVisible()
      await seek.press('Home')
      await button('Jump to 0:04 by Alex').click()
      await expect(seek).toHaveValue('4')
      await button('Listen').click()
      await button('Approve').click()
      await expect(dialog.getByText(/Approved/)).toBeVisible({ timeout: 15000 })
      await expect(dialog.getByText(/Keep this transition/)).toBeVisible()
      await button('Delivery').click()
      for (const name of ['Download WAV', 'Download review kit']) {
        const download = client.waitForEvent('download')
        await client.getByText(name, { exact: true }).click()
        const bytes = readFileSync(await (await download).path())
        if (name.endsWith('WAV')) expect(bytes.equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
        else expect(bytes.toString('utf8', 0, 18)).toBe('STEMPROOF-REVIEW-1')
      }
      await client.locator('.fc-scroll-area').evaluate(el => el.scrollTop = 0)
      await client.evaluate(() => window.scrollTo(0, 0))
      await client.screenshot({ path: info.outputPath('review.png') })
      await button('Toggle color theme').click()
      await client.setViewportSize({ width: 375, height: 800 })
      await client.evaluate(() => window.scrollTo(0, 0))
      await client.screenshot({ path: info.outputPath('phone.png'), fullPage: true })
      expect(await client.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      await client.getByText('Verify deliverable in offline verifier', { exact: true }).click()
      await expect(client.getByText(/This mix matches your campaign brief/).first()).toBeVisible()
      await dialog.getByLabel('Close review').click()
      await share.click()
      await dialog.getByText('Refresh all links with wallet').click()
      await expect(dialog.getByText(/Approved/)).toBeVisible()
      await expect(dialog.getByLabel('Private link')).toHaveCount(0)
      await dialog.getByText('Revoke link').click()
      await expect(dialog.getByText('Revoked')).toBeVisible()
      const gone = client.waitForResponse(r => r.status() === 410)
      await client.goto(link)
      await gone
      await expect(client.getByText('Review unavailable')).toBeVisible()
    } finally { await client.close() }
  })
})
