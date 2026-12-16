import { test, expect } from './offline'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto'
import { canonical } from '../../packages/ui/src/managedTrust'

test('offline historical review requires an independent root and rejects changed bytes', async ({ page }) => {
  const [policy, validators] = await Promise.all(
    ['policy.json', 'validators.toml'].map((name) => readFile('fixtures/trust/' + name, 'utf8')),
  )
  const keys = generateKeyPairSync('ed25519')
  const root = {
    issuer: 'Offline trial',
    publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
  }
  const issuedAt = Number(JSON.parse(policy!).issuedAt) * 1000
  const asOf = Math.min(Date.now() - 1000, issuedAt + 86400000)
  const payload = {
    version: 1,
    network: 'testnet',
    space: randomUUID(),
    project: randomUUID(),
    id: randomUUID(),
    revision: 1,
    issuer: root.issuer,
    issuedAt,
    asOf,
    expires: issuedAt + 86400000,
    policy,
    validators,
    revocations: [],
  }
  const signature = sign(null, Buffer.from(canonical(payload)), keys.privateKey).toString('hex')
  const file = (data: unknown) => ({
    name: 'trial.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
  await page.getByTestId('brief').setInputFiles('fixtures/briefs/a.json')
  await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
  const status = page.getByTestId('status-a')
  await page.getByRole('button', { name: 'More review options' }).click()
  await expect(page.getByText('Managed review', { exact: true })).toBeVisible()
  const open = () => page.getByLabel('Signed package').setInputFiles(file({ payload, signature }))
  await open()
  await expect(page.getByRole('alert').filter({ hasText: 'Review required' })).toBeVisible()
  await page.getByLabel('Independent roots').setInputFiles(file([root]))
  await open()
  await expect(status).toContainText('Pass', { timeout: 15000 })
  await expect(page.getByText(/Offline trial/).first()).toBeVisible()
  // A genuine signature does not extend coverage past an effective withdrawal.
  const withdrawn = {
    ...payload,
    revocations: [{ bindingId: randomUUID(), effectiveAt: issuedAt + 1, reasonCode: 'compromised' }],
  }
  await page.getByLabel('Signed package').setInputFiles(
    file({
      payload: withdrawn,
      signature: sign(null, Buffer.from(canonical(withdrawn)), keys.privateKey).toString('hex'),
    }),
  )
  await expect(page.getByText(/covering the purchase date/).first()).toBeVisible()
  await open()
  await expect(status).toContainText('Pass', { timeout: 15000 })
  await page.getByLabel('Independent roots').setInputFiles(file([{ ...root, issuer: 'Rotated' }]))
  await open()
  await expect(page.getByRole('alert').filter({ hasText: 'Review required' })).toBeVisible()
  await expect(status).not.toContainText('Pass')
  await page.getByLabel('Independent roots').setInputFiles(file([root]))
  await page
    .getByLabel('Signed package')
    .setInputFiles(file({ payload: { ...payload, validators: validators + ' ' }, signature }))
  await expect(page.getByRole('alert').filter({ hasText: 'Review required' })).toBeVisible()
  await page.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
  await expect(status).toContainText('Pass', { timeout: 15000 })
})
