import { readFile } from 'node:fs/promises'
import { extract } from './pdf-text'
import { selectFiles } from './recut-fixture'
import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'
const home = pathToFileURL('dist/product/studio/index.html').href
test('real historical walkthrough switches briefs and leaves an empty personal review', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto(home + '#listen')
  await page.getByRole('button', { name: 'Check both licenses' }).waitFor()
  const equal = await page.evaluate(async () => {
    const decoder = new OfflineAudioContext(2, 1, 48000)
    const [a, b] = await Promise.all(['a', 'b'].map(async id => {
      const response = await fetch('./examples/masters/' + id + '.wav')
      return decoder.decodeAudioData(await response.arrayBuffer())
    }))
    return [a, b].every(track => track?.numberOfChannels === 2 && track.duration === 15) &&
      [0, 1].every(channel => {
        const other = b!.getChannelData(channel)
        return a!.getChannelData(channel).every((sample, i) => sample === other[i])
      })
  })
  expect(equal).toBe(true)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  for (const side of ['B', 'A']) {
    await page.getByRole('button', { name: 'Play Master ' + side }).click()
    await expect(page.getByRole('button', { name: 'Pause Master ' + side })).toBeVisible()
    await expect(page.getByRole('button', { name: 'View receipt for Master ' + side })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    await expect.poll(() => page.getByLabel('Playback position').inputValue()).not.toBe('0')
    await page.getByRole('button', { name: 'Pause Master ' + side }).click()
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Check both licenses' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Verified example' })).toBeVisible()
  await expect(page.getByText('Master A matches the brief for Northstar Spring.')).toBeVisible()
  await page.getByRole('button', { name: 'Try another campaign' }).click()
  async function matchingReport(id: string) {
    await expect(page.getByRole('row', { name: /Payments Pass Pass/ })).toBeVisible()
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download matching report · Master ' + id.toUpperCase() }).click(),
    ])
    expect(file.suggestedFilename()).toBe('example-testnet-review-' + id + '-pass.pdf')
    const text = (await extract(await readFile(await file.path()))).replace(/\s/g, '')
    expect(text).toContain('Examplepurchaseandexamplereviewfiles.')
    const order = JSON.parse(await readFile('fixtures/orbit/receipts/' + id + '/order.json', 'utf8'))
    const brief = JSON.parse(await readFile('fixtures/orbit/briefs/' + id + '.json', 'utf8'))
    for (const value of [order.transactionHash, brief.campaignId, 'TRANSFERS_MATCH'])
      expect(text).toContain(value)
    for (const item of order.purchase.items)
      expect(text).toContain('scope/slot:' + item.slot + 'PASSPERMISSIONS_MATCH')
  }
  await matchingReport('a')
  await page.getByRole('button', { name: 'Northstar Winter', exact: true }).click()
  await expect(page.getByText('Master B matches the brief for Northstar Winter.')).toBeVisible({ timeout: 15000 })
  await matchingReport('b')
  await page.getByRole('button', { name: 'Receipt for Master B' }).click()
  const modalFitsViewport = async () => {
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const box = await dialog.boundingBox()
    const viewport = page.viewportSize()!
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThan(200)
    expect(box!.height).toBeGreaterThan(80)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1)
  }
  await modalFitsViewport()
  for(const amount of [2,3,4]) await expect(page.getByRole('row',{name:new RegExp(amount+' XLM')})).toHaveCount(1)
  const payments = page.locator('.payments-section:visible')
  await payments.getByText('Network and transaction details').click()
  const { purchase, transactionHash } = JSON.parse(await readFile('fixtures/orbit/receipts/b/order.json', 'utf8'))
  const { transactions } = JSON.parse(await readFile('fixtures/orbit/index.json', 'utf8'))
  const capture = transactions.find((tx: { hash: string }) => tx.hash === transactionHash)
  await expect(payments.getByText(String(capture.ledger), { exact: true })).toBeVisible()
  await expect(payments).toContainText('Historical testnet')
  await expect(payments.getByRole('link', { name: 'View transaction' })).toHaveAttribute(
    'href', 'https://stellar.expert/explorer/testnet/tx/' + capture.hash)
  await expect(payments.getByRole('link', { name: 'View checkout contract' })).toHaveAttribute(
    'href', 'https://lab.stellar.org/r/testnet/contract/' + purchase.checkout)
  await page.keyboard.press('Escape')
  await page.getByText('Master A · fail report').click()
  await modalFitsViewport()
  const download = page.waitForEvent('download')
  await page.getByTestId('pdf-a').click()
  expect((await download).suggestedFilename()).toContain('example-testnet-review-a-fail')
  await page.keyboard.press('Escape')
  await page.getByText('Checking your own mix').click()
  await modalFitsViewport()
  await expect(page.getByRole('dialog')).toContainText('review kit from a trusted independent source')
  await page.keyboard.press('Escape')
  await page.getByText('Verify my own WAV').click()
  await expect(page.getByTestId('wav-a')).toHaveValue('')
  for (const id of ['policy', 'validators', 'brief', 'wav-b'])
    await expect(page.getByTestId(id)).toHaveValue('')
  await expect(page.getByTestId('review-a')).toHaveCount(0)
})
test('connected editor uses the original local verification and clears the edit on change', async ({
  page,
}) => {
  await page.goto(home + '#editor')
  await selectFiles(page)
  await page.getByRole('button', { name: 'Verify original' }).click()
  await page.getByLabel('Start (seconds)').fill('1.234')
  await expect(page.getByText('0:01.234 – 0:07.234')).toBeVisible()
  await page.getByLabel('Preview volume').fill('75')
  await page.getByText('Advanced timing and levels').click()
  const start = page.getByLabel('Start frame', { exact: true })
  await expect(start).toHaveValue('59232')
  await start.fill('432000')
  await expect(page.getByText('0:09.000 – 0:15.000')).toBeVisible()
  await page.getByRole('button', { name: 'Change files' }).click()
  await expect(start).toHaveCount(0)
})
test('a brief requires the client use time and no inherited campaign', async ({ page }) => {
  await page.goto(home + '#brief')
  const dialog = page.getByRole('dialog', { name: 'Create campaign brief' })
  await expect(dialog.getByLabel('Intended use date and time (UTC)')).toHaveValue('')
  await expect(dialog.getByLabel('Client name')).toBeVisible()
  await dialog.getByRole('button', { name: 'Existing IDs' }).click()
  await expect(dialog.getByLabel('Campaign ID (64 hex characters)')).toHaveValue('')
})

test('example report keeps artwork and actions clear at every layout breakpoint', async ({ page }) => {
  await page.goto(home + '#listen')
  await page.getByRole('button', { name: 'Check both licenses' }).click()
  await page.getByRole('button', { name: 'Try another campaign' }).click()
  const report = page.locator('.study-report').first()
  await expect(report.getByText('Identical audio')).toBeVisible()
  for (const width of [320, 375, 480, 540, 768, 900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    const gaps = await report.evaluate((section) => {
      const rect = (selector: string) => section.querySelector(selector)!.getBoundingClientRect()
      const sleeves = [...section.querySelectorAll('.compare-sleeves svg')].map((el) =>
        el.getBoundingClientRect(),
      )
      return [
        Math.min(...sleeves.map((s) => s.top)) - rect('.downloads').bottom,
        sleeves[1]!.left - sleeves[0]!.right,
        rect('.room-note').top - rect('.compare').bottom,
        rect('.downloads button').top - rect('.downloads p').bottom,
      ]
    })
    expect(gaps[0], 'Downloads at ' + width).toBeGreaterThanOrEqual(16)
    expect(gaps[1], 'Sleeves at ' + width).toBeGreaterThanOrEqual(4)
    expect(gaps[2]).toBeGreaterThanOrEqual(16)
    expect(gaps[3]).toBeGreaterThanOrEqual(8)
  }
})
