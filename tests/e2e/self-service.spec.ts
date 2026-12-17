import { readFile } from 'node:fs/promises'
import { extract } from './pdf-text'
import { selectFiles } from './recut-fixture'
import { restoreJournal } from './studio-fixture'
import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'
const home = pathToFileURL('dist/product/studio/index.html').href
test('real historical walkthrough switches briefs and leaves an empty personal review', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto(home + '#app')
  await page.getByRole('button', { name: 'Skip tour' }).click()
  await page.getByRole('link', { name: 'Try the example' }).click()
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
  await page.getByRole('button', { name: 'Master B', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  for (const side of ['A', 'B']) {
    await page.getByRole('button', { name: 'Master ' + side, exact: true }).click()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await page.getByRole('button', { name: 'Pause' }).click()
  }
  await page.getByRole('button', { name: 'Check both licenses' }).click()
  await expect(page.getByText('Master A matches the brief for Campaign A.')).toBeVisible()
  await page.getByRole('button', { name: 'Try another campaign' }).click()
  async function matchingReport(id: string) {
    await expect(page.getByRole('row', { name: /Payments Pass Pass/ })).toBeVisible()
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download matching report · Master ' + id.toUpperCase() }).click(),
    ])
    expect(file.suggestedFilename()).toBe('example-testnet-review-' + id + '-pass.pdf')
    const text = (await extract(await readFile(await file.path()))).replace(/\s/g, '')
    const capture = JSON.parse(await readFile('fixtures/receipts/' + id + '/capture.json', 'utf8'))
    const brief = JSON.parse(await readFile('fixtures/briefs/' + id + '.json', 'utf8'))
    for (const value of [capture.hash, brief.campaignId, 'SCOPE_MATCH', 'TRANSFERS_MATCH'])
      expect(text).toContain(value)
  }
  await matchingReport('a')
  await page.getByRole('button', { name: 'Campaign B', exact: true }).click()
  await expect(page.getByText('Master B matches the brief for Campaign B.')).toBeVisible({ timeout: 15000 })
  await matchingReport('b')
  await page.getByText('Inspect payments · Master B').click()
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
  await expect(page.getByRole('row', { name: /2 XLM/ })).toHaveCount(3)
  const payments = page.locator('.payments-section:visible')
  await payments.getByText('Network and transaction details').click()
  const capture = JSON.parse(await readFile('fixtures/receipts/b/capture.json', 'utf8'))
  await expect(payments.getByText(String(capture.ledger), { exact: true })).toBeVisible()
  const { purchase } = JSON.parse(await readFile('fixtures/receipts/b/order.json', 'utf8'))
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
  await expect(page.getByRole('dialog')).toContainText('independently verified issuer roots')
  await page.keyboard.press('Escape')
  await page.getByText('Verify my own WAV').click()
  await expect(page.getByTestId('wav-a')).toHaveValue('')
  for (const id of ['policy', 'validators', 'brief', 'wav-b'])
    await expect(page.getByTestId(id)).toHaveValue('')
  await expect(page.getByTestId('review-a')).toHaveCount(0)
})
test('create a local mix before trust, save a template and bind to a validated workspace', async ({
  page,
}) => {
  await page.goto(home + '#new')
  await page.getByLabel('Project name').fill('Field recording')
  await page.getByRole('button', { name: 'Add recordings' }).click()
  for (const name of ['Drums', 'Bass', 'Keys']) {
    await page
      .getByLabel(name + ' WAV', { exact: true })
      .setInputFiles('fixtures/audio/' + name.toLowerCase() + '.wav')
    await expect(page.getByText('Replace', { exact: true })).toHaveCount(
      ['Drums', 'Bass', 'Keys'].indexOf(name) + 1,
    )
    if (name === 'Drums') {
      const prompt = page.waitForEvent('dialog')
      const click = page.getByRole('button', { name: 'Load sample stems' }).click()
      const dialog = await prompt
      const message = dialog.message()
      await dialog.dismiss()
      await click
      expect(message).toContain('Replace Drums')
      await expect(page.getByText('Replace', { exact: true })).toHaveCount(1)
    }
  }
  await page.getByRole('button', { name: 'Mute bass' }).click()
  await page.getByRole('button', { name: 'Save as template' }).click()
  await expect(page.getByText('Saved in Templates')).toBeVisible()
  await page.goto(home + '#projects')
  await page.reload()
  await page.getByRole('button', { name: 'Preview mix' }).click()
  await expect(page.locator('.draft-preview path')).toHaveCount(2)
  await page.getByRole('button', { name: 'Pause preview' }).click()
  await expect(page.getByRole('button', { name: 'Play preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Close preview' }).click()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('button', { name: 'Unmute bass' })).toBeVisible()
  await page.getByRole('button', { name: 'Set up contributors' }).click()
  await page.getByText('Review team and payouts').click()
  await expect(page.getByRole('heading', { name: 'Set up your team' })).toBeVisible()
  await page.getByText('Use separate review files').click()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await expect(page.getByLabel('Project name for invitations')).toHaveValue('Field recording')
  await page.getByRole('button', { name: 'Edit identifiers' }).click()
  const id = await page.getByLabel('Campaign ID', { exact: true }).inputValue()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  await expect(page.getByRole('button', { name: 'Unmute bass' })).toBeVisible()
  await page.getByRole('button', { name: /1\. Details & brief/ }).click()
  await page.getByLabel('Project name for invitations').fill('Revised campaign')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.goto(home + '#projects')
  await page.getByText('Revised campaign').waitFor()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByLabel('Project name for invitations')).toHaveValue('Revised campaign')
  await page.goto(home + '#templates')
  await page.getByText('Use template').click()
  await page.getByText('Set up contributors').click()
  await page.getByText('Review team and payouts').click()
  await expect(page.getByLabel('Project name for invitations')).toHaveValue('Field recording copy')
  await page.getByRole('button', { name: 'Edit identifiers' }).click()
  await expect(page.getByLabel('Campaign ID', { exact: true })).not.toHaveValue(id)
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByLabel('Payment wallet address')).toHaveValue('')
  await page.goto(home + '#templates')
  await page.getByRole('button', { name: 'Delete Field recording' }).click()
  await page.getByRole('button', { name: 'Confirm delete' }).click()
  await expect(page.getByText('Use template')).toHaveCount(0)
  await page.goto(home + '#projects')
  await expect(page.getByText('Revised campaign')).toBeVisible()
})
test('task routes fit all release widths and help is searchable', async ({ page }) => {
  test.setTimeout(90000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const route of [
    'app',
    'new',
    'templates',
    'editor',
    'contributor',
    'workspace',
    'verify',
    'projects',
    'settings',
    'team',
  ]) {
    await page.goto(home + '#' + route)
    await page.waitForFunction((r) => location.hash === '#' + r, route)
    await page.waitForTimeout(120)
    for (const width of [320, 375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 860 })
      const problem = await page.evaluate(() => {
        const art = document.querySelector('.deck')?.getBoundingClientRect()
        const copy = document.querySelector('.welcome-copy')?.getBoundingClientRect()
        const control = document.querySelector('.welcome-transport')?.getBoundingClientRect()
        if (art && copy && art.left < copy.right && art.top < copy.bottom) return 'art overlap'
        if (art && control && art.bottom > control.top - 8) return 'player overlap'
        return document.documentElement.scrollWidth > innerWidth ? 'overflow' : ''
      })
      expect(problem, route + ' ' + width).toBe('')
    }
  }
  await page.getByRole('button', { name: 'Help', exact: true }).click()
  await page.getByLabel('Search help').fill('recovery')
  await expect(page.getByText('Recover an order')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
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

test('handoff notes are personalized, local and separate from the licensing request', async ({ page }) => {
  await page.goto(home + '#templates')
  await page.getByText('Contributor request', { exact: true }).click()
  await page.getByLabel('Recipient name').fill('Session musician')
  await page.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('bass')
  const download = page.waitForEvent('download')
  await page.getByText('Download instructions').click()
  const { readFile } = await import('node:fs/promises')
  const text = await readFile(await (await download).path(), 'utf8')
  expect(text).toContain('Session musician')
  expect(text).toContain('your bass contribution')
  await page.getByText('Back to templates').click()
  await page.getByText('Client delivery', { exact: true }).click()
  await expect(page.getByText(/A listening copy alone/)).toBeVisible()
  await expect(page.getByLabel('Recipient name')).toHaveValue('')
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

test('a bare workspace opens projects and keeps recovery available on demand', async ({ page }) => {
  await page.goto(home + '#workspace')
  await expect(page.getByRole('heading', { name: 'Projects on this device' })).toBeVisible()
  await expect(page.getByLabel('Team setup file')).toHaveCount(0)
  await page.getByRole('link', { name: 'Payment history and recovery' }).click()
  await expect(page.getByText('No orders on this device')).toBeVisible()
  await expect(page.getByLabel('Team setup file')).toBeHidden()
  await page.getByText('Recover an order from files').press('Enter')
  await page.getByText('Use separate review files').click()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await expect(page.getByText('Import recovery journal')).toBeVisible()
})

test('payment history reopens the original pending transaction after a reload', async ({ page }) => {
  await restoreJournal(page, home + '#workspace')
  await page.goto(home + '#payments')
  await page.reload()
  const payment = page.getByRole('link', { name: /Reconciling payment/ })
  await expect(payment).toContainText('Do not pay again')
  await payment.click()
  await expect(page.getByRole('heading', { name: 'Review payment' })).toBeVisible()
  await page.getByText('Use separate review files').click()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await expect(page.getByText('Reconciling payment', { exact: true })).toBeVisible()
  await expect(page.getByText('Recover evidence from a file')).toBeVisible()
})
