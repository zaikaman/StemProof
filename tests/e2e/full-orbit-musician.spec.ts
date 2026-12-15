import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

test('phone recovery keeps a replacement key out of a named request', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#invited')
  await page.getByText('Lost the file or passphrase?').click()
  await expect(page.getByText(/revoke the old binding/i)).toBeVisible()
  const pass = crypto.randomUUID()
  await page.getByLabel('Passphrase', { exact: true }).fill(pass)
  await page.getByLabel('Confirm passphrase').fill(pass)
  const saved = page.waitForEvent('download')
  await page.getByText('Create and download key').click()
  const backup = await (await saved).path()
  await page.getByText('Already have a request or offer?').click()
  const { purchase } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
  const { items, ...context } = purchase
  const { campaignId, recipientId } = JSON.parse(readFileSync('fixtures/briefs/a.json', 'utf8'))
  const policy = JSON.parse(readFileSync('fixtures/trust/policy.json', 'utf8'))
  const request = {
    schema: 'stemproof/invitation/3',
    brief: null,
    introduction: { project: '', client: '', producer: '', musician: 'Different alias' },
    account: { publicKey: items[0].musician, displayLabel: policy.signers[0].displayLabel },
    file: {
      schema: 'stemproof/request/1',
      ...context,
      slot: 0,
      source: items[0].source,
      terms: {
        campaignId,
        recipientId,
        useCode: 1,
        editor: policy.signers[3].publicKey,
        validFrom: '1',
        validUntil: '3000000000',
        initialRecipe: null,
      },
    },
  }
  const send = () =>
    page.getByLabel('Request or offer file').setInputFiles({
      name: 'request.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(request)),
    })
  request.file.networkId = '00'.repeat(32)
  await send()
  await expect(page.getByText(/Unrecognized testnet deployment/)).toBeVisible()
  request.file.networkId = context.networkId
  await send()
  await expect(page.getByText(/The musician name differs/)).toBeVisible()
  await page.getByLabel('Your original recording').setInputFiles('fixtures/audio/bass.wav')
  await expect(page.getByText(/Recording mismatch/)).toBeVisible()
  await page.getByText('Set up or unlock a signing key').click()
  await page.getByRole('button', { name: 'Use existing' }).click()
  await page.getByLabel('Encrypted key file').setInputFiles(backup)
  await page.getByLabel('Passphrase', { exact: true }).fill(pass)
  await page.getByRole('button', { name: 'Unlock key', exact: true }).click()
  await expect(page.getByText(/unlocked key doesn’t match/)).toBeVisible()
  await expect(page.getByText('Sign quote', { exact: true })).toHaveCount(0)
})
