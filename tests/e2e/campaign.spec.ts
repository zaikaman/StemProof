import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { reviewKit } from '../../packages/ui/src/reviewKit.ts'
import { test, expect } from './offline'

test('multi-file offline review downloads from #listen, switches campaign and rejects invalid files', async ({
  page,
}) => {
  test.setTimeout(60000)
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#listen')
  await page.getByRole('button', { name: '3. Switch campaign' }).click()

  const briefs: { name: string; mimeType: string; buffer: Buffer }[] = []
  let kitDownload: { name: string; mimeType: string; buffer: Buffer } | undefined

  for (const name of ['Northstar Spring', 'Northstar Winter']) {
    await page.getByRole('button', { name, exact: true }).click()
    const offline = page.getByRole('button', { name: 'Review offline' })
    await offline.click()
    await expect(page.getByRole('dialog', { name: 'Offline review for ' + name })).toBeVisible()
    await expect(page.getByRole('button', { name: /\.spcheck$/i })).toHaveCount(0)
    const [briefFile] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: name + ' brief.json' }).click(),
    ])
    briefs.push({
      name: briefFile.suggestedFilename(),
      mimeType: 'application/json',
      buffer: await readFile(await briefFile.path()),
    })
    if (!kitDownload) {
      const [kitFile] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Review kit' }).click(),
      ])
      kitDownload = {
        name: kitFile.suggestedFilename(),
        mimeType: 'application/octet-stream',
        buffer: await readFile(await kitFile.path()),
      }
    }
    await page.keyboard.press('Escape')
    await expect(offline).toBeFocused()
  }

  await page.goto(pathToFileURL('dist/product/offline/verifier.html').href + '#verify')
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  const input = page.getByLabel('Open campaign and recordings')
  const wavs = await Promise.all(
    ['a', 'b'].map(async (id) => ({
      name: 'Master ' + id.toUpperCase() + '.wav',
      mimeType: 'audio/wav',
      buffer: await readFile('fixtures/orbit/masters/' + id + '.wav'),
    })),
  )

  await input.setInputFiles([wavs[1]!, briefs[0]!, wavs[0]!, kitDownload!])
  await expect(page.getByTestId('status-a')).toContainText('Pass')
  await expect(page.getByTestId('status-b')).toContainText('Fail')

  await input.setInputFiles(briefs[1]!)
  await expect(page.getByTestId('status-b')).toContainText('Pass')
  await expect(page.getByTestId('status-a')).toContainText('Fail')

  const alteredKit = Buffer.from(kitDownload!.buffer)
  alteredKit[0] = 0
  await input.setInputFiles({ ...kitDownload!, buffer: alteredKit })
  await expect(page.getByRole('alert')).toContainText(
    'This kit could not be opened. Get a fresh copy from a trusted source.',
  )

  await input.setInputFiles({
    name: 'Campaign A.spcheck',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('{}'),
  })
  await expect(page.getByRole('alert')).toContainText('Unsupported file type.')
})

test('offline verifier and #verify accept WAV, backup, brief.json and review-kit.spteam together', async ({
  page,
}) => {
  test.setTimeout(60000)
  const [policy, validators, briefA, briefB, stripped, backup, masterB] = await Promise.all([
    readFile('fixtures/trust/policy.json'),
    readFile('fixtures/trust/validators.toml'),
    readFile('fixtures/briefs/a.json'),
    readFile('fixtures/briefs/b.json'),
    readFile('fixtures/masters/stripped.wav'),
    readFile('fixtures/masters/a.stpf'),
    readFile('fixtures/masters/b.wav'),
  ])
  const kit = Buffer.from(reviewKit(policy, validators))

  await page.goto(pathToFileURL('dist/product/offline/verifier.html').href + '#verify')
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  const input = page.getByLabel('Open campaign and recordings')
  await input.setInputFiles([
    { name: 'stripped.wav', mimeType: 'audio/wav', buffer: stripped },
    { name: 'a.stpf', mimeType: 'application/octet-stream', buffer: backup },
    { name: 'brief.json', mimeType: 'application/json', buffer: briefA },
    { name: 'review-kit.spteam', mimeType: 'application/octet-stream', buffer: kit },
  ])
  await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })

  await page.getByRole('button', { name: 'Reset' }).click()
  await input.setInputFiles([
    { name: 'review-kit.spteam', mimeType: 'application/octet-stream', buffer: kit },
    { name: 'policy.json', mimeType: 'application/json', buffer: policy },
  ])
  await expect(page.getByRole('alert')).toContainText(
    'Choose either review-kit.spteam or separate policy.json and validators.toml.',
  )

  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#verify')
  await page.getByLabel('Open campaign and recordings').setInputFiles([
    { name: 'Master B.wav', mimeType: 'audio/wav', buffer: masterB },
    { name: 'brief.json', mimeType: 'application/json', buffer: briefB },
    { name: 'review-kit.spteam', mimeType: 'application/octet-stream', buffer: kit },
  ])
  await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
})
