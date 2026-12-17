import { readFileSync } from 'node:fs'
import { test, expect } from './offline'
import { fixture, jsonFile, offlineStudio, selectFiles } from './recut-fixture'
import { createKeyFile } from '../../apps/studio/src/keys/crypto'

test('recognized but unapproved editor, changing recipient, campaign and end of use', async ({ page }) => {
  const check = await offlineStudio(page)
  const secret = crypto.randomUUID()
  const other = await createKeyFile('editor', secret, secret)
  const policy = fixture('trust/policy.json')
  policy.signers.push({ ...policy.signers[3], participantId: other.publicKey, publicKey: other.publicKey, displayLabel: 'Other editor' })
  await selectFiles(page, policy)
  const verify = page.getByRole('button', { name: 'Verify original' })
  const noOutput = async () => expect(page.getByRole('button', { name: /Download/ })).toHaveCount(0)
  await verify.click()
  await page.getByLabel('Encrypted editor key').setInputFiles(jsonFile(other))
  await page.getByLabel('Passphrase').fill(secret)
  await page.getByRole('button', { name: 'Sign recut' }).click()
  await expect(page.getByRole('alert')).toContainText(/fingerprint/)
  await noOutput()
  await page.getByRole('button', { name: 'Change files' }).click()
  const brief = fixture('briefs/a.json')
  for (const [change, reason] of [
    [{ recipientId: '0'.repeat(64) }, 'RECIPIENT_MISMATCH'],
    [{ campaignId: '1'.repeat(64) }, 'CAMPAIGN_MISMATCH'],
    [{ useAt: '1893456000' }, 'OUT_OF_SCOPE'],
  ] as const) {
    await page.getByLabel('Client brief').setInputFiles(jsonFile({ ...brief, ...change }))
    await expect(page.getByLabel('Start frame', { exact: true })).toHaveCount(0)
    await verify.click()
    await expect(page.getByRole('alert')).toContainText(reason)
    await expect(page.getByRole('link', { name: 'Start a new approval round' })).toHaveCount(0)
    await noOutput()
  }
  check()
})

test('changed grants cannot authorize export, including manual review and prohibited edits', async ({ page }) => {
  const check = await offlineStudio(page)
  await selectFiles(page)
  await page.getByLabel('Production WAV').setInputFiles('fixtures/masters/stripped.wav')
  for (const [flags, reason] of [['255', 'REVIEW_TERMS'], [' 63', 'ARRANGEMENT_MISMATCH']] as const) {
    const buffer = readFileSync('fixtures/masters/a.stpf')
    const offset = buffer.indexOf('"flags":127')
    expect(offset).toBeGreaterThan(0)
    buffer.write(flags, offset + 8)
    await page.getByLabel('Evidence backup').setInputFiles({ name: 'changed.stpf', mimeType: 'application/octet-stream', buffer })
    await page.getByRole('button', { name: 'Verify original' }).click()
    await expect(page.getByRole('alert')).toContainText(reason)
    await expect(page.getByRole('link', { name: 'Start a new approval round' })).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('TERMS_CHANGED')
    await expect(page.getByRole('button', { name: /Sign recut|Download/ })).toHaveCount(0)
  }
  check()
})
