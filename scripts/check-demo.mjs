import { chromium, expect } from '@playwright/test'
import { hash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

async function saveDownload(page, trigger, target) {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger.click()])
  await download.saveAs(target)
  return target
}

async function checkOfflinePaymentsAndScope(page, slot, expectMismatch) {
  await page.getByRole('button', { name: new RegExp('^Master ' + slot.toUpperCase() + ' (Pass|Fail)$') }).click()
  await page.getByRole('tab', { name: 'Payments' }).click()
  const payments = page.locator('.payments-section')
  await expect(payments.getByRole('heading', { name: 'Matched transfers' })).toBeVisible()
  await expect(payments).toContainText('Confirmed against the supplied policy and validator set.')
  if (expectMismatch) {
    await page.getByRole('tab', { name: 'Checks' }).click()
    await expect(page.locator('.checks')).toContainText('CAMPAIGN_MISMATCH')
  }
}

export async function checkDemo(origin) {
  const browser = await chromium.launch()
  const directory = await mkdtemp(join(tmpdir(), 'stemproof-demo-'))
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const external = []
    page.on('dialog', dialog => {
      // Studio warns about the unsaved mix when opening the downloaded file.
      if (dialog.type() === 'beforeunload') return dialog.accept()
      external.push('prompt')
      return dialog.dismiss()
    })
    await page.context().routeWebSocket(/.*/, socket => { external.push('socket'); return socket.close() })
    await page.context().route(/^https?:/, route => {
      const request = route.request()
      if (new URL(request.url()).origin === origin && ['GET', 'HEAD'].includes(request.method())) return route.continue()
      external.push(request.resourceType())
      return route.abort()
    })
    page.setDefaultTimeout(15000)
    const button = name => page.getByRole('button', { name, exact: true })
    const visible = locator => locator.waitFor({ state: 'visible' })
    await page.goto(origin + '/#listen')
    await visible(page.getByText('Northstar Spring'))
    await button('View receipt for Master A').click()
    const receipt = page.getByRole('dialog')
    await visible(receipt.getByText('Matched transfers'))
    await expect(receipt.locator('tbody tr')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await button('Play').click()
    await button('Play Master B').click()
    await expect.poll(() => page.getByLabel('Playback position').inputValue()).not.toBe('0')
    await button('Pause Master B').click()
    await button('Check both licenses').click()
    await visible(page.getByText('Master A matches the brief for Northstar Spring.'))
    await expect(page.getByRole('row', { name: /Campaign & rights/ })).toContainText('Wrong campaign')
    await button('Try another campaign').click()

    // Download the exact offline files judges receive under Northstar Spring.
    await button('Review offline').click()
    const dialog = page.getByRole('dialog')
    const masterA = await saveDownload(page, dialog.getByRole('button', { name: 'Master A.wav' }), join(directory, 'Master A.wav'))
    const masterB = await saveDownload(page, dialog.getByRole('button', { name: 'Master B.wav' }), join(directory, 'Master B.wav'))
    const springBrief = await saveDownload(
      page,
      dialog.getByRole('button', { name: 'Northstar Spring brief.json' }),
      join(directory, 'Northstar Spring brief.json'),
    )
    const kit = await saveDownload(page, dialog.getByRole('button', { name: 'Review kit' }), join(directory, 'review-kit.spteam'))
    const verifier = await saveDownload(
      page,
      dialog.getByRole('link', { name: 'Offline verifier' }),
      join(directory, 'verifier.html'),
    )
    await page.keyboard.press('Escape')

    await button('Northstar Winter').click()
    await visible(page.getByText('Master B matches the brief for Northstar Winter.'))
    await expect(page.getByRole('row', { name: /Campaign & rights/ })).toContainText('Wrong campaign')
    await button('Review offline').click()
    const winterBrief = await saveDownload(
      page,
      page.getByRole('dialog').getByRole('button', { name: 'Northstar Winter brief.json' }),
      join(directory, 'Northstar Winter brief.json'),
    )
    await page.keyboard.press('Escape')

    const [report] = await Promise.all([
      page.waitForEvent('download'),
      button('Download matching report · Master B').click(),
    ])
    expect((await readFile(await report.path())).subarray(0, 5).toString()).toBe('%PDF-')
    await button('Change one sample in Master B').click()
    await visible(page.getByRole('row', { name: /Audio\s+Pass\s+Fail\s+Audio changed/ }))
    await visible(page.getByRole('row', { name: 'Payments Pass Pass' }))
    await button('Restore Master B').click()
    await visible(page.getByText('Master B matches the brief for Northstar Winter.'))

    await page.goto(origin + '/#developers')
    const vectors = page.getByRole('region', { name: 'Version 4 test vectors' })
    await vectors.getByRole('button', { name: 'USDC treasury' }).click()
    await expect(vectors.getByRole('status')).toContainText('MUXED_PAYEE_MATCH')
    await expect(page.locator('.dev-output h2')).toContainText('Pass')
    await page.getByRole('button', { name: /^Northstar Winter\b/ }).click()
    await expect(page.locator('.dev-output h2')).toContainText('Fail')
    const [sdk] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download SDK' }).click(),
    ])
    const sums = await (await fetch(origin + '/integrations/SHA256SUMS')).text()
    expect(hash('sha256', await readFile(await sdk.path()))).toBe(sums.split(' ')[0])
    await page.goto(origin + '/#marketplace')
    const cards = page.locator('.mp-card')
    await visible(cards.first())
    await cards.first().getByRole('button', { name: /^Play / }).click()
    await visible(cards.first().getByRole('button', { name: /^Pause / }))
    await cards.first().getByRole('button', { name: 'Add to Studio' }).click()
    await button('Add to mix').click()
    await visible(page.locator('.ar-channel').first())

    // Confirm downloaded brief labels match before offline verification.
    expect(JSON.parse(await readFile(springBrief, 'utf8')).label).toBe('Northstar Spring')
    expect(JSON.parse(await readFile(winterBrief, 'utf8')).label).toBe('Northstar Winter')

    const complianceFile = async name => {
      const response = await fetch(origin + '/examples/compliance/' + name)
      expect(response.ok).toBe(true)
      return { name, mimeType: name.endsWith('.txt') ? 'text/plain' : 'application/octet-stream', buffer: Buffer.from(await response.arrayBuffer()) }
    }
    const spring = await complianceFile('spring.stpf')
    const matching = await complianceFile('spring.txt')
    const wrong = await complianceFile('winter.txt')
    await page.context().setOffline(true)
    await page.goto(pathToFileURL(verifier).href)
    await page.getByLabel('Open campaign and recordings').setInputFiles([masterA, masterB, springBrief, kit])
    await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
    await expect(page.getByTestId('status-b')).toContainText('Fail', { timeout: 15000 })
    await checkOfflinePaymentsAndScope(page, 'a', false)
    await checkOfflinePaymentsAndScope(page, 'b', true)

    await page.getByLabel('Use my own brief').setInputFiles(winterBrief)
    await expect(page.getByTestId('status-a')).toContainText('Fail', { timeout: 15000 })
    await expect(page.getByTestId('status-b')).toContainText('Pass', { timeout: 15000 })
    await checkOfflinePaymentsAndScope(page, 'a', true)
    await checkOfflinePaymentsAndScope(page, 'b', false)

    await page.reload()
    await page.getByText('Check private campaign compliance', { exact: true }).click()
    const panel = page.locator('.zk-review')
    await panel.getByLabel(/Redacted file/).setInputFiles(spring)
    await panel.getByLabel(/Independent brief/).setInputFiles(wrong)
    await expect(panel).toContainText('ZK_INPUT_MISMATCH')
    await panel.getByLabel(/Independent brief/).setInputFiles(matching)
    await expect(panel).toContainText('ZK_PROOF_MATCH')
    expect(external).toEqual([])
    console.log('Verified playback, campaign names, reasons, PDF, tamper, restore, catalog and downloaded offline verifier (both WAVs, both briefs, review kit, PLONK match and mismatch).')
  } finally {
    await browser.close()
    await rm(directory, { recursive: true, force: true })
  }
}
