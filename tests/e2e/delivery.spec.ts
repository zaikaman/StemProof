import { test, expect } from './offline'
import { paidStudio } from './studio-fixture'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

test('signed edition replay, stripped recovery, recipient and campaign denials', async ({
  page,
  context,
}) => {
  test.setTimeout(120000)
  await paidStudio(page)
  const brief = page.getByLabel('Client brief JSON')
  await brief.setInputFiles('fixtures/briefs/a.json')
  await expect(page.getByLabel('Signed private WAV')).toBeEnabled()
  await page.getByRole('button', { name: 'Review and sign' }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByText(/Signing cancelled/)).toBeVisible()
  await expect(page.getByText(/Saved editions/)).toHaveCount(0)
  await page.getByLabel('Signed private WAV').setInputFiles('fixtures/masters/a.wav')
  const button = (name: string) => page.getByRole('button', { name: 'Download ' + name, exact: true })
  async function save(name: string) {
    const event = page.waitForEvent('download')
    await button(name).click()
    return (await event).path()
  }
  await expect(button('listening WAV')).toBeEnabled({ timeout: 10000 })
  await expect(page.getByText('Verified edition', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mute bass' }).click()
  await expect(button('private WAV')).toBeDisabled()
  await page.getByText('Saved editions (1)').click()
  await page.getByRole('button', { name: /Open [a-f0-9]{16}/ }).click()
  await expect(button('private WAV')).toBeEnabled()
  const clean = await save('listening WAV')
  const raw = await save('private WAV')
  const backup = await save('backup')
  expect(readFileSync(raw).equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
  expect(readFileSync(clean).equals(readFileSync('fixtures/audio/mix.wav'))).toBe(true)
  expect(
    readFileSync(backup).equals(readFileSync(raw).subarray(2880052, 2880052 + readFileSync(backup).length)),
  ).toBe(true)
  expect(readFileSync(backup).equals(readFileSync('fixtures/masters/a.stpf'))).toBe(true)
  expect(readFileSync(clean).equals(readFileSync('fixtures/masters/stripped.wav'))).toBe(true)
  const client = await context.newPage()
  await client.goto(pathToFileURL('dist/verifier.html').href + '#verify')
  for (const [id, path] of [
    ['policy', 'fixtures/trust/policy.json'],
    ['validators', 'fixtures/trust/validators.toml'],
    ['brief', 'fixtures/briefs/a.json'],
    ['wav-a', clean],
    ['backup-a', backup],
  ] as const) {
    await client.getByTestId(id).setInputFiles(
      id === 'wav-a' || id === 'backup-a'
        ? {
            name: id === 'wav-a' ? 'clean.wav' : 'copy.stpf',
            mimeType: 'application/octet-stream',
            buffer: readFileSync(path),
          }
        : path,
    )
  }
  await expect(client.getByTestId('status-a')).toContainText('Pass', { timeout: 20000 })
  await client.getByTestId('brief').setInputFiles('fixtures/briefs/b.json')
  await expect(client.getByTestId('status-a')).toContainText('Fail')
  await brief.setInputFiles({
    name: 'client.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        ...JSON.parse(readFileSync('fixtures/briefs/a.json', 'utf8')),
        recipientId: '0'.repeat(64),
      }),
    ),
  })
  await expect(page.getByText('Listening only', { exact: true })).toBeVisible()
  await expect(button('listening WAV')).toBeEnabled()
  await expect(button('private WAV')).toBeDisabled()
  await expect(button('backup')).toBeDisabled()
  expect(readFileSync(await save('listening WAV')).equals(readFileSync(clean))).toBe(true)
  await brief.setInputFiles('fixtures/briefs/b.json')
  await expect(page.getByText(/licensed for the requested campaign/).first()).toBeVisible()
  await expect(button('listening WAV')).toBeDisabled()
  await expect(button('private WAV')).toBeDisabled()
  await expect(button('backup')).toBeDisabled()
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#app')
  await expect(page.getByText('Latest delivery preparation')).toBeVisible()
  await expect(page.getByText('Recent delivery files')).toBeVisible()
  await expect(page.getByRole('link', { name: /Edition [a-f0-9]{16}/ })).toHaveCount(1)
})

test('private contents require every handoff and a matching edition', async ({ page }) => {
  const { reviewPage, outcome } = await import('./review-fixture')
  await reviewPage(page)
  const wav = page.getByTestId('wav-a')
  await wav.setInputFiles('fixtures/masters/stripped.wav')
  await outcome(page, 'a', 'Unknown')
  const backup = readFileSync('fixtures/masters/a.stpf')
  const index = backup.indexOf('"flags":127')
  expect(index).toBeGreaterThan(0)
  backup.write('125', index + 8)
  await page.getByTestId('backup-a').setInputFiles({
    name: 'changed.stpf',
    mimeType: 'application/octet-stream',
    buffer: backup,
  })
  await outcome(page, 'a', 'Fail')
  await expect(page.getByTestId('original-a-0')).toHaveCount(0)
  await expect(page.getByTestId('pdf-a')).toHaveCount(0)
  await expect(page.getByTestId('json-a')).toHaveCount(1)
  await wav.setInputFiles('fixtures/masters/a.wav')
  await outcome(page, 'a', 'Pass')
  const report = async () => {
    const event = page.waitForEvent('download')
    await page.getByTestId('json-a').first().click()
    return JSON.parse(readFileSync(await (await event).path(), 'utf8'))
  }
  const master = await report()
  await wav.setInputFiles('fixtures/masters/recut.wav')
  await outcome(page, 'a', 'Pass')
  const cut = await report()
  expect(cut.context.editionDigest).not.toEqual(master.context.editionDigest)
  expect(cut.context.orderDigest).toEqual(master.context.orderDigest)
  expect(cut.context.txHash).toEqual(master.context.txHash)
  expect(cut.context.transfers).toEqual(master.context.transfers)
  await wav.setInputFiles('fixtures/masters/b.wav')
  await outcome(page, 'a', 'Fail')
  await expect(page.getByRole('button', { name: /Check editing permissions/ })).toHaveCount(0)
})
