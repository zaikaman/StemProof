import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { test, expect } from './offline'

test('three-file offline review authenticates the package, switches campaign and rejects altered evidence', async ({
  page,
}) => {
  test.setTimeout(60000)
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#listen')
  await page.getByRole('button', { name: '3. Switch campaign' }).click()
  const packages = []
  for (const id of ['A', 'B']) {
    await page.getByRole('button', { name: 'Campaign ' + id, exact: true }).click()
    await page.getByText('Save this comparison for offline review').click()
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Campaign ' + id + '.spcheck' }).click(),
    ])
    await page.keyboard.press('Escape')
    packages.push({
      name: file.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: await readFile(await file.path()),
    })
  }
  await page.goto(pathToFileURL('dist/product/offline/verifier.html').href + '#verify')
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  const input = page.getByLabel('Open campaign and recordings')
  const wavs = await Promise.all(
    ['a', 'b'].map(async (id) => ({
      name: 'Master ' + id + '.wav',
      mimeType: 'audio/wav',
      buffer: await readFile('fixtures/masters/' + id + '.wav'),
    })),
  )
  await input.setInputFiles([wavs[1]!, packages[0]!, wavs[0]!])
  await expect(page.getByTestId('status-a')).toContainText('Pass')
  await expect(page.getByTestId('status-b')).toContainText('Fail')
  await input.setInputFiles(packages[1]!)
  await expect(page.getByTestId('status-b')).toContainText('Pass')
  await expect(page.getByTestId('status-a')).toContainText('Fail')
  const altered = JSON.parse(packages[1]!.buffer.toString())
  altered.brief = JSON.parse(packages[0]!.buffer.toString()).brief
  await input.setInputFiles({ ...packages[1]!, buffer: Buffer.from(JSON.stringify(altered)) })
  await expect(page.getByText(/Campaign could not be authenticated/)).toBeVisible()
  await expect(page.getByTestId('status-b')).toHaveCount(0)
  await input.setInputFiles([packages[0]!, packages[1]!])
  await expect(page.getByText(/Campaign could not be authenticated/)).toBeVisible()
})
