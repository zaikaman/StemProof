import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { reviewKit } from '../../packages/ui/src/reviewKit'
import { test, expect } from './offline'
import {
  initSync,
  orderDigest,
  consentDigest,
  singleQuoteDigest,
  verifySignature,
} from '../../generated/stemproof.js'

const app = pathToFileURL('dist/product/studio/index.html').href
const kit = {
  name: 'team.spteam',
  mimeType: 'application/octet-stream',
  buffer: Buffer.from(
    reviewKit(readFileSync('fixtures/trust/policy.json'), readFileSync('fixtures/trust/validators.toml')),
  ),
}

test('client brief, producer invitation, saved progress and independent musician review', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000)
  const client = await browser.newPage({ offline: true })
  const reviewer = await browser.newPage({ offline: true })
  await client.goto(app + '#brief')
  const dialog = client.getByRole('dialog')
  await dialog.getByLabel('Campaign label').fill('Winter')
  await dialog.getByLabel('Client name').fill('Different Studio')
  await dialog.getByLabel('Intended use date').fill('2026-12-16T00:00')
  const brief = client.waitForEvent('download')
  await dialog.getByText('Download campaign brief').click()
  const path = await (await brief).path()
  const details = JSON.parse(readFileSync(path, 'utf8'))
  expect(details.label).toBe('Winter · Different Studio')
  expect(details.campaignId).toMatch(/^[0-9a-f]{64}$/)
  expect(details.recipientId).not.toBe(details.campaignId)
  await page.goto(app + '#new')
  await page.getByLabel('Project name').fill('Late summer')
  await page.getByText('Add recordings').click()
  for (const part of ['Drums', 'Bass', 'Keys']) {
    await page
      .getByLabel(part + ' WAV', { exact: true })
      .setInputFiles('fixtures/audio/' + part.toLowerCase() + '.wav')
    await expect(page.getByText('Replace', { exact: true })).toHaveCount(
      ['Drums', 'Bass', 'Keys'].indexOf(part) + 1,
    )
  }
  await page.getByText('Set up contributors').click()
  await page.getByLabel('Producer name').fill('Alex')
  await page.getByLabel('Client name').fill('Sound Room')
  await page.getByLabel('Who played drums').fill('River')
  await page.getByLabel('Email for drums').fill('river@example.com')
  await page.getByLabel('Who played bass').fill('Other musician')
  await page.getByRole('button', { name: 'Invite a reviewer' }).click()
  await page.getByLabel('Reviewer name').fill('Sam')
  await page.getByLabel('Reviewer email').fill('sam@example.com')
  await expect(page.getByText('Draft reviewer email')).toHaveAttribute('href', /Independent%20reviewer/)
  await page.getByRole('button', { name: 'Done' }).click()
  expect(decodeURIComponent((await page.getByText('Draft email').getAttribute('href')) ?? '')).toContain(
    'Sam · sam@example.com',
  )
  await expect(page.getByText('Draft email')).toHaveAttribute('href', /^mailto:/)
  await page.getByText('Continue with reviewed team').click()
  const guest = await browser.newPage({ viewport: { width: 375, height: 812 }, offline: true })
  try {
    await guest.goto(app + '#invited')
    await expect(guest.getByText('You’ve been invited to play')).toBeVisible()
    const secret = crypto.randomUUID()
    await guest.getByLabel('Passphrase', { exact: true }).fill(secret)
    await guest.getByLabel('Confirm passphrase').fill(secret)
    const keyDownload = guest.waitForEvent('download')
    await guest.getByRole('button', { name: 'Create and download key' }).click()
    const key = readFileSync(await (await keyDownload).path())
    const policy = JSON.parse(readFileSync('fixtures/trust/policy.json', 'utf8'))
    const drummer = policy.signers[0]
    drummer.publicKey = JSON.parse(key.toString()).publicKey
    drummer.displayLabel = 'River'
    await guest
      .getByLabel('Encrypted key file')
      .setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: key })
    await guest.getByLabel('Passphrase', { exact: true }).fill(secret)
    await guest.getByRole('button', { name: 'Unlock key', exact: true }).click()
    await guest.getByLabel('Public testnet address').fill(drummer.payout.slice(0, -1) + 'A')
    await expect(guest.getByText('Download public details')).toHaveCount(0)
    await guest.getByLabel('Public testnet address').fill(drummer.payout)
    const registration = guest.waitForEvent('download')
    await guest.getByText('Download public details').click()
    const publicData = readFileSync(await (await registration).path())
    expect(JSON.parse(publicData.toString())).toEqual({
      schema: 'stemproof/musician-public/1',
      publicKey: drummer.publicKey,
      payout: drummer.payout,
    })
    await reviewer.goto(app + '#reviewer')
    await reviewer.getByText('Create a team file').click()
    for (const [index, signer] of policy.signers.entries()) {
      const role = 'Signer ' + (index + 1)
      await reviewer.getByLabel(role + ' label').fill(signer.displayLabel)
      if (index === 0) {
        await reviewer
          .getByLabel(role + ' public details')
          .setInputFiles({ name: 'musician-public.json', mimeType: 'application/json', buffer: publicData })
        await expect(reviewer.getByLabel(role + ' public key')).toHaveValue(drummer.publicKey)
      } else {
        await reviewer.getByLabel(role + ' public key').fill(signer.publicKey)
        if (signer.role === 'musician') await reviewer.getByLabel(role + ' payout').fill(signer.payout)
      }
      await reviewer.getByLabel('Confirmed signer ' + (index + 1)).check()
    }
    await reviewer.getByLabel('I independently verified').check()
    await reviewer.getByText('Validate & generate policy').click()
    await reviewer.getByText('Review and send team file').click()
    await expect(reviewer.getByText('Download team setup file')).toBeDisabled()
    await reviewer.getByLabel('I independently checked').check()
    const generated = reviewer.waitForEvent('download')
    await reviewer.getByText('Download team setup file').click()
    const localKit = { ...kit, buffer: readFileSync(await (await generated).path()) }
    await page.getByLabel('Team setup file').setInputFiles(localKit)
    await page.getByRole('button', { name: /2\. Team & roster/ }).click()
    const drums = page.getByLabel('Reviewed drums musician')
    await page.getByLabel('Reviewed keys musician').selectOption('open')
    await page.getByLabel('Reviewed bass musician').selectOption('open')
    await drums.selectOption(policy.signers[1].publicKey)
    await expect(page.getByText('Account selected')).toBeVisible()
    await expect(page.getByText(/The names differ/)).toBeVisible()
    const alias = page.getByRole('checkbox', { name: /I confirmed that River uses/ })
    await alias.check()
    await drums.selectOption(drummer.publicKey)
    await expect(page.getByText(/The names differ/)).toHaveCount(0)
    const checked = page.getByRole('checkbox', { name: /I checked the account and payout.*drums/ })
    await checked.check()
    const player = page.getByLabel('Who played drums')
    await player.fill('River Blue')
    await expect(page.getByRole('checkbox', { name: /I confirmed that River Blue uses/ })).not.toBeChecked()
    await player.fill('River')
    await expect(checked).not.toBeChecked()
    await checked.check()
    await expect(page.getByText('Confirmed by you')).toBeVisible()
    await page.getByRole('button', { name: /1\. Details & brief/ }).click()
    await page.getByRole('button', { name: 'Edit identifiers' }).click()
    const id = page.getByLabel('Campaign ID', { exact: true })
    const original = await id.inputValue()
    await page.getByRole('button', { name: 'Done' }).click()
    await page
      .getByLabel('Import client brief')
      .setInputFiles({ name: 'brief.json', mimeType: 'application/json', buffer: readFileSync(path) })
    await expect(page.getByText('The campaign or client differs')).toBeVisible()
    for (const name of ['Late summer', 'Sound Room', 'Winter', 'Different Studio'])
      await expect(page.locator('.brief-compare').getByText(name, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Edit identifiers' }).click()
    await expect(id).toHaveValue(original)
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible()
    await page.goto(app + '#projects')
    await page.reload()
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await page.getByLabel('Team setup file').setInputFiles(localKit)
    await expect(page.getByText('The campaign or client differs')).toBeVisible()
    await page.getByText('Discard import').click()
    await page.getByRole('button', { name: 'Edit identifiers' }).click()
    await expect(id).toHaveValue(original)
    await page.getByRole('button', { name: 'Done' }).click()
    await page
      .getByLabel('Import client brief')
      .setInputFiles({ name: 'brief.json', mimeType: 'application/json', buffer: readFileSync(path) })
    await page.getByText('Use brief details').click()
    await page.getByRole('button', { name: 'Edit identifiers' }).click()
    await expect(id).toHaveValue(details.campaignId)
    await page.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: /2\. Team & roster/ }).click()
    await expect(page.getByLabel('Client name')).toHaveValue('Different Studio')
    await page.getByRole('button', { name: /1\. Details & brief/ }).click()
    await page.getByLabel('Project name for invitations').fill('Late summer')
    await page.getByText('Use brief details').click()
    await expect(page.getByLabel('Project name for invitations')).toHaveValue('Winter')
    await page
      .getByLabel('Payment wallet address')
      .fill(JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8')).purchase.payer)
    await page.getByLabel('Who can edit').selectOption({ index: 1 })
    await page.getByLabel('Use from').fill('2026-12-15T22:20')
    await page.getByLabel('Use until').fill('2027-01-01T00:00')
    await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
    await page.getByText('Save and prepare requests').click()
    await expect(
      page.getByRole('group', { name: /drums · Awaiting quote/ }).locator('.signer-line'),
    ).toContainText('River')
    await expect(page.locator('.signer-line').getByText('Open to roster')).toHaveCount(2)
    const downloaded = page.waitForEvent('download')
    await page.getByText('Download drums request').click()
    const file = readFileSync(await (await downloaded).path())
    expect(file.toString()).not.toMatch(/river@example|Other musician|sam@example|Late summer|Sound Room/)
    const envelope = JSON.parse(file.toString())
    expect(envelope.account).toEqual({ publicKey: drummer.publicKey, displayLabel: 'River' })
    expect(file.toString()).not.toContain(drummer.payout)
    expect(envelope.introduction).toEqual({
      project: 'Winter',
      producer: 'Alex',
      client: 'Different Studio',
      musician: 'River',
    })
    expect(envelope.file.terms.recipientId).toBe(details.recipientId)
    await page.goto(app + '#projects')
    await page.reload()
    await expect(page.getByText(/Waiting for quotes · 0 of 3/)).toBeVisible()
    await expect(page.getByText(/River · drums · Awaiting quote/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Manage requests' })).toBeVisible()
    expect(envelope.brief).toEqual(details)
    await guest.goto(app + '#contributor')
    const altered = { ...envelope, introduction: { ...envelope.introduction, client: 'Sound Room' } }
    await guest.getByLabel('Request or offer file').setInputFiles({
      name: 'altered.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(altered)),
    })
    await expect(guest.getByText(/invitation and brief disagree/)).toBeVisible()
    await guest
      .getByLabel('Request or offer file')
      .setInputFiles({ name: 'drums-request.json', mimeType: 'application/json', buffer: file })
    await expect(guest.getByText('Winter', { exact: true })).toBeVisible()
    await expect(guest.getByText('Producer’s selection')).toBeVisible()
    await expect(guest.getByText('Winter · Different Studio')).toBeVisible()
    await guest.getByLabel('Compare my brief').setInputFiles('fixtures/briefs/a.json')
    await expect(guest.getByText(/Signing is paused/)).toBeVisible()
    await guest
      .getByLabel('Compare my brief')
      .setInputFiles({ name: 'brief.json', mimeType: 'application/json', buffer: readFileSync(path) })
    await expect(guest.getByText(/Both copies/)).toBeVisible()
    await expect(guest.getByText('Alex')).toBeVisible()
    await expect(guest.getByText('Different Studio', { exact: true })).toBeVisible()
    await expect(guest.getByText(/Names are unverified/)).toBeVisible()
    await expect(guest.getByText('Expected recording')).toBeHidden()
    const input = guest.getByLabel('Your original recording')
    await input.setInputFiles('fixtures/audio/bass.wav')
    await expect(guest.getByText(/Recording mismatch/)).toBeVisible()
    await expect(guest.getByLabel('Price in XLM')).toHaveCount(0)
    await input.setInputFiles('fixtures/audio/drums.wav')
    await expect(guest.getByLabel('Price in XLM')).toBeVisible()
    await expect(guest.getByLabel('Listen to your recording')).toBeVisible()
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await guest.getByLabel('Price in XLM').fill('2')
    await guest.getByLabel('Payout address').fill('invalid')
    await guest.getByLabel('Agreement', { exact: true }).fill('One short ad')
    await guest.getByText('Review my quote').click()
    await expect(guest.getByRole('alert')).toBeVisible()
    await guest.getByLabel('Payout address').fill(drummer.payout)
    await guest.getByRole('checkbox', { name: /Make shorter versions/ }).check()
    await guest.getByText('Review my quote').click()
    const approval = guest.getByRole('checkbox', { name: /I approve/ })
    await expect(approval).toBeDisabled()
    await guest.getByText('Set up or unlock my signing key').click()
    await guest.getByRole('button', { name: 'Use existing' }).click()
    await guest
      .getByLabel('Encrypted key file')
      .setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: key })
    await guest.getByLabel('Passphrase', { exact: true }).fill(secret)
    await guest.getByRole('button', { name: 'Unlock key', exact: true }).click()
    await expect(approval).toBeEnabled()
    await approval.check()
    const response = guest.waitForEvent('download', { timeout: 10000 })
    await guest.getByRole('button', { name: 'Sign quote' }).click()
    const quote = readFileSync(await (await response).path())
    await page.getByRole('button', { name: 'Manage requests' }).click()
    await page.getByLabel('Team setup file').setInputFiles(localKit)
    await page
      .getByLabel('Review returned quote')
      .setInputFiles({ name: 'drums-quote.json', mimeType: 'application/json', buffer: quote })
    await expect(page.getByText('Quotes 1/3')).toBeVisible()
    await page.goto(app + '#projects')
    await expect(page.getByText(/Waiting for quotes · 1 of 3/)).toBeVisible()
    await expect(page.getByText(/River · drums · Quote received/)).toBeVisible()
    await expect(page.getByText('Next quote from Other musician')).toBeVisible()
    await expect(page.getByText(/Next deadline/)).toBeVisible()
    // Reopen a pre-confirmation round with a real signed response already saved.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const opened = indexedDB.open('stemproof-studio')
          opened.onerror = () => reject(opened.error)
          opened.onsuccess = () => {
            const db = opened.result
            const tx = db.transaction('projects', 'readwrite')
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onabort = () => {
              db.close()
              reject(tx.error)
            }
            const cursor = tx.objectStore('projects').openCursor()
            cursor.onsuccess = () => {
              const row = cursor.result
              if (!row) return
              const record = row.value
              for (const player of record.data.project.people.musicians) delete player.confirmation
              row.update(record)
              row.continue()
            }
          }
        }),
    )
    await page.reload()
    await page.getByRole('button', { name: 'Manage requests' }).click()
    await page.getByLabel('Team setup file').setInputFiles(localKit)
    await expect(page.getByText('Review saved assignments')).toBeVisible()
    await expect(page.getByText('Download drums request')).toHaveCount(0)
    await page.getByLabel('Reviewed bass musician').selectOption('open')
    await page.getByLabel('Reviewed keys musician').selectOption('open')
    await drums.selectOption(policy.signers[1].publicKey)
    await alias.check()
    await page.getByText('Save assignments and continue').click()
    await expect(page.getByText(/signed by a different musician/)).toBeVisible()
    await drums.selectOption(drummer.publicKey)
    await checked.check()
    await page.getByText('Save assignments and continue').click()
    await expect(page.getByText('Quotes 1/3')).toBeVisible()
    await expect(page.locator('.signer-line').first()).toContainText('River')
    // A historic delivery cannot establish a payment for this new team or campaign.
    await client.goto(app + '#verify')
    await client.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
    await client
      .getByTestId('brief')
      .setInputFiles({ name: 'client.json', mimeType: 'application/json', buffer: readFileSync(path) })
    await client.getByLabel('Review kit', { exact: true }).setInputFiles(localKit)
    await expect(client.getByText('Replace review kit')).toBeVisible()
    await expect(client.getByTestId('status-a')).toContainText('Fail')
    await expect(client.getByText('Check editing permissions in Editor')).toHaveCount(0)
    await guest.goto(app + '#app')
    await expect(guest.getByRole('dialog')).toHaveCount(0)
    await expect(guest.getByText(/Quote downloaded · Return/)).toBeVisible()

    // Exercise an unsigned order locally. No wallet submission or settlement.
    initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
    const { schema, privateTerms, quoteSignature, item, ...context } = JSON.parse(quote.toString())
    const bytes = (value: unknown) => Buffer.from(JSON.stringify(value))
    const publicKey = Buffer.from(drummer.publicKey, 'hex')
    expect(
      verifySignature(
        publicKey,
        singleQuoteDigest(bytes({ ...context, item })),
        Buffer.from(quoteSignature, 'hex'),
      ),
    ).toBe(true)
    const { purchase } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
    const items = purchase.items.map(({ signature, ...part }: Record<string, unknown>) => ({
      ...part,
      acceptBefore: item.acceptBefore,
    }))
    items[0] = item
    const offer = { schema: 'stemproof/offer/1', purchase: { ...context, items }, slot: 0, privateTerms }
    await guest.goto(app + '#contributor')
    await guest.getByLabel('Request or offer file').setInputFiles({
      name: 'final.json',
      mimeType: 'application/json',
      buffer: bytes({ ...envelope, file: offer }),
    })
    await input.setInputFiles('fixtures/audio/drums.wav')
    await expect(approval).toBeDisabled()
    await guest.getByText('Set up or unlock my signing key').click()
    await guest.getByRole('button', { name: 'Use existing' }).click()
    await guest
      .getByLabel('Encrypted key file')
      .setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: key })
    await guest.getByLabel('Passphrase', { exact: true }).fill(secret)
    await guest.getByRole('button', { name: 'Unlock key', exact: true }).click()
    await expect(approval).not.toBeChecked()
    await approval.check()
    const consentFile = guest.waitForEvent('download')
    await guest.getByRole('button', { name: 'Sign consent' }).click()
    const consent = JSON.parse(readFileSync(await (await consentFile).path(), 'utf8'))
    const digest = orderDigest(
      bytes({ ...context, items: items.map((part: object) => ({ ...part, signature: '00'.repeat(64) })) }),
    )
    expect(consent.orderDigest).toBe(Buffer.from(digest).toString('hex'))
    expect(verifySignature(publicKey, consentDigest(digest, 0), Buffer.from(consent.signature, 'hex'))).toBe(
      true,
    )
    await expect(approval).toBeDisabled()
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await page.goto(app + '#app')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Continue working')).toBeVisible()
    await expect(page.getByText(/Waiting for quotes · 1 of 3/)).toBeVisible()
    await page.clock.setFixedTime(new Date(Number(item.acceptBefore) * 1000))
    await page.reload()
    await expect(page.getByText(/Ask River for a new quote/)).toBeVisible()
    await page.getByRole('button', { name: 'Duplicate' }).press('Enter')
    await expect(page.getByText('Saved on this device')).toBeVisible()
    await page.getByRole('button', { name: 'Back to projects' }).press('Enter')
    await page.getByLabel('Project status').selectOption('Drafts')
    await expect(page.getByText('Winter copy', { exact: true })).toBeVisible()
    await expect(page.getByText(/Ask River/)).toHaveCount(0)
  } finally {
    await guest.close()
    await reviewer.close()
    await client.close()
  }
})

test('client sees one recovery path, checks independent kit, switches brief and opens original in editor', async ({
  page,
  browser,
}) => {
  const reviewer = await browser.newPage({ offline: true })
  await reviewer.goto(app + '#reviewer')
  await reviewer.getByText('Check existing review files').click()
  await reviewer.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await reviewer.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await reviewer.getByText('Check trust files').click()
  await reviewer.getByLabel('I independently checked').check()
  const reviewed = reviewer.waitForEvent('download')
  await reviewer.getByText('Download team setup file').click()
  const reviewedKit = { ...kit, buffer: readFileSync(await (await reviewed).path()) }
  expect(reviewedKit.buffer.equals(kit.buffer)).toBe(true)
  await reviewer.close()
  await page.goto(app + '#verify')
  await page.getByTestId('wav-a').setInputFiles('fixtures/masters/stripped.wav')
  await expect(page.getByText('Copy request for producer')).toBeVisible()
  await expect(page.getByText('Add evidence backup')).toBeVisible()
  await expect(page.getByText('Unverified payment claims')).toBeHidden()
  await page.getByTestId('backup-a').setInputFiles('fixtures/masters/a.stpf')
  await expect(page.getByText('Add your campaign brief')).toBeVisible()
  await page.getByTestId('brief').setInputFiles('fixtures/briefs/b.json')
  await page.getByLabel('Review kit', { exact: true }).setInputFiles(reviewedKit)
  await expect(page.getByText('Copy message to producer')).toBeVisible()
  await expect(page.getByText('This mix doesn’t match your campaign.')).toBeVisible()
  await page.getByTestId('brief').setInputFiles('fixtures/briefs/a.json')
  await expect(page.getByText('This mix matches your campaign brief.')).toBeVisible()
  await page.getByText('License & splits').click()
  const account = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8')).purchase.items[0].payee
  await page.getByLabel('Check my public payout address').fill(account)
  await expect(page.getByText(/transferred to this account/)).toBeVisible()
  await page
    .getByLabel('Review kit', { exact: true })
    .setInputFiles({ ...kit, buffer: kit.buffer.subarray(0, 6) })
  await expect(page.getByRole('alert')).toContainText('could not be opened')
  await expect(page.getByTestId('status-a')).toContainText('Unknown')
  await expect(page.getByText('Check editing permissions in Editor')).toHaveCount(0)
  await page.getByLabel('Review kit', { exact: true }).setInputFiles(reviewedKit)
  await page.getByText('Check editing permissions in Editor').click()
  await page.getByText('Verify original').click()
  await expect(page.getByText('Verified original')).toBeVisible()
  const wave = page.locator('canvas').first()
  const box = await wave.boundingBox()
  await wave.click({ position: { x: box!.width * 0.75, y: 20 } })
  await expect
    .poll(async () => Number(await page.getByLabel('Start (seconds)').inputValue()))
    .toBeGreaterThan(7)
})

test('phone filters recover a missing result and a conflicting local edit', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(app + '#new')
  await page.getByLabel('Project name').fill('Original')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  const other = await context.newPage()
  await other.goto(app + '#projects')
  await other.getByRole('button', { name: 'Resume' }).click()
  await other.getByText('Rename Original').click()
  await other.getByLabel('Project name').fill('Newer version')
  await expect(other.getByText('Saved on this device')).toBeVisible()
  await other.getByRole('button', { name: 'Done' }).click()
  await page.getByLabel('Project name').fill('Stale edit')
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('changed elsewhere')
  await alert.getByRole('button', { name: 'Reopen saved project' }).press('Enter')
  await expect(page.getByText('Rename Newer version')).toBeVisible()
  await page.goto(app + '#projects')
  await page.getByLabel('Project status').selectOption('Drafts')
  await page.getByLabel('Find project').fill(' newer ')
  await expect(page.getByText('Newer version', { exact: true })).toBeVisible()
  await page.getByLabel('Project status').selectOption('In progress')
  await page.getByRole('button', { name: 'Clear filters' }).press('Enter')
  await expect(page.getByLabel('Find project')).toBeFocused()
  await page.getByRole('button', { name: 'Duplicate' }).press('Enter')
  await expect(page.getByLabel('Project name')).toHaveValue('Newer version copy')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Resume' })).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
