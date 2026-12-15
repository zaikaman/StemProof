import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { fixture, jsonFile, offlineStudio, selectFiles } from './recut-fixture'

test('cold review of each independent edition without a key or previous edition', async ({ page }) => {
  const check = await offlineStudio(page)
  await selectFiles(page)
  await page.getByRole('button', { name: 'Verify original' }).click()
  await page.getByText('Advanced timing and levels').click()
  const start = page.getByLabel('Start frame', { exact: true })
  await expect(start).toHaveValue('0')
  await start.fill('432001')
  await expect(page.getByRole('alert')).toContainText('leaves six seconds')
  await expect(page.getByLabel('Encrypted editor key')).toHaveCount(0)
  await start.fill('432000')
  await expect(page.getByText('0:09.000 – 0:15.000')).toBeVisible()
  await page.getByRole('button', { name: 'Play recut' }).click()
  await page.getByRole('button', { name: 'Pause recut' }).click()
  await page.getByRole('button', { name: 'Change files' }).click()
  await page.getByLabel('Production WAV').setInputFiles('fixtures/masters/stripped.wav')
  await expect(start).toHaveCount(0)
  await page.getByLabel('Evidence backup').setInputFiles('fixtures/masters/a.stpf')
  await page.getByRole('button', { name: 'Verify original' }).click()
  await expect(start).toHaveValue('0')
  check()
})

for (const name of ['recut', 'a']) {
  test('independent verifier opens ' + name + ' in isolation', async ({ page }) => {
    await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
    for (const [id, path] of [
      ['policy', 'trust/policy.json'], ['validators', 'trust/validators.toml'],
      ['brief', 'briefs/a.json'], ['wav-a', 'masters/' + name + '.wav'],
    ] as const) await page.getByTestId(id).setInputFiles('fixtures/' + path)
    await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
  })
}

test('disposable musician unlocks and signs a local request, without submitting an order', async ({ page }) => {
  const check = await offlineStudio(page)
  await page.clock.setFixedTime(new Date('2026-12-15T10:42:27Z'))
  await page.getByRole('button', { name: 'Contributor' }).click()
  const secret = crypto.randomUUID()
  await page.getByLabel('Passphrase', { exact: true }).fill(secret)
  await page.getByLabel('Confirm passphrase').fill(secret)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Create and download key' }).click()
  const key = readFileSync(await (await download).path())
  await page.getByLabel('Encrypted key file').setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: key })
  await page.getByLabel('Passphrase', { exact: true }).fill(secret)
  await page.getByRole('button', { name: 'Unlock key' }).click()
  const { items, ...context } = fixture('receipts/a/order.json').purchase
  const { campaignId, recipientId, useCode } = fixture('briefs/a.json')
  const request = { ...context, orderId: crypto.randomUUID().replaceAll('-', '').repeat(2),
    schema: 'stemproof/request/1', slot: 0, source: items[0].source,
    terms: { campaignId, recipientId, useCode, editor: fixture('trust/policy.json').signers[3].publicKey,
      validFrom: '1796083200', validUntil: '1893456000', initialRecipe: null } }
  const fields = page.getByRole('region', { name: 'Musician approval' }).locator('input[type=file]')
  const other = fixture('trust/policy.json').signers[1]
  const account = {publicKey:other.publicKey,displayLabel:other.displayLabel}
  const introduction = {project:'',client:'',producer:'',musician:other.displayLabel}
  await fields.first().setInputFiles(jsonFile({schema:'stemproof/invitation/3',introduction,brief:null,account,file:request}))
  await expect(page.getByText(/unlocked key doesn’t match/)).toBeVisible()
  await fields.first().setInputFiles(jsonFile(request))
  await expect(page.getByText(/unlocked key doesn’t match/)).toHaveCount(0)
  await fields.last().setInputFiles('fixtures/audio/drums.wav')
  await expect(page.getByText('Recording matches.')).toBeVisible()
  await page.getByLabel('Price in XLM').fill('2')
  await page.getByLabel('Payout address').fill(items[0].payee)
  await page.getByLabel('Agreement', { exact: true }).fill('Local contributor signing exercise')
  await page.getByRole('checkbox', { name: /Make shorter versions/ }).check()
  await page.getByRole('button',{name:'Review my quote'}).click()
  await page.getByRole('checkbox', { name: /I approve/ }).check()
  const signed = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Sign quote' }).click()
  const quote = JSON.parse(readFileSync(await (await signed).path(), 'utf8'))
  expect(quote.item.musician).toBe(JSON.parse(key.toString()).publicKey)
  expect(quote.quoteSignature).toMatch(/^[a-f0-9]{128}$/)
  const unsigned = items.map(({ signature, ...fields }: { signature: string }) => fields)
  unsigned[0] = quote.item
  await fields.first().setInputFiles(jsonFile({
    schema: 'stemproof/offer/1', slot: 0, privateTerms: quote.privateTerms,
    purchase: { ...context, orderId: request.orderId, items: unsigned },
  }))
  await expect(page.getByRole('checkbox', {name:/I approve this entire order/})).toBeVisible()
  const brief = fixture('briefs/a.json')
  const paired = {
    schema: 'stemproof/invitation/2',
    introduction: {project:brief.label,client:'',producer:'',musician:''},
    brief,
    file: {
      schema: 'stemproof/offer/1', slot: 0, privateTerms: quote.privateTerms,
      purchase: { ...context, orderId: request.orderId, items: unsigned },
    },
  }
  for (const patch of [{recipientId:crypto.randomUUID().replaceAll('-', '').repeat(2)}, {useAt:request.terms.validUntil}]) {
    await fields.first().setInputFiles(jsonFile({...paired,brief:{...brief,...patch}}))
    await expect(page.getByText(/invitation and brief disagree/)).toBeVisible()
    await expect(page.getByRole('button',{name:'Sign consent'})).toHaveCount(0)
  }
  await fields.first().setInputFiles(jsonFile({...paired,schema:'stemproof/invitation/3',account}))
  await expect(page.getByText(/selected account differs from the quote signer/)).toBeVisible()
  await fields.first().setInputFiles(jsonFile(paired))
  await expect(page.getByText('Forwarded brief')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /I approve this entire order/ })).toBeDisabled()
  await page.getByLabel('Encrypted key file').setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: key })
  await page.getByLabel('Passphrase', { exact: true }).fill(secret)
  await page.getByRole('button', { name: 'Unlock key' }).click()
  await expect(page.getByRole('checkbox', { name: /I approve this entire order/ })).toBeEnabled()
  await page.getByRole('checkbox', { name: /I approve this entire order/ }).press('Space')
  const consent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Sign consent' }).press('Enter')
  const approval = JSON.parse(readFileSync(await (await consent).path(), 'utf8'))
  expect(approval.privateTerms).toEqual(quote.privateTerms)
  expect(approval.signature).toMatch(/^[a-f0-9]{128}$/)
  expect(approval.signature).not.toBe(quote.quoteSignature)
  check()
})
