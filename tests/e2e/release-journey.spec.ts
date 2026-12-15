import { test, expect } from './offline'
import { paidStudio } from './studio-fixture'
import { reviewPage, outcome } from './review-fixture'
import { readFileSync } from 'node:fs'
import { checkoutFixture } from './checkout/fixture'

test('revised quotes, wallet refusal and two browser interruptions allow one simulated send', async ({
  context,
  page,
}, info) => {
  test.setTimeout(90_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    const before = await page.evaluate(() => window.checkout.approveAndInterrupt())
    expect(before).toEqual({
      staleRefused: true,
      walletRefused: true,
      signed: 3,
      approvals: 1,
      stage: 'signed_unsent',
      status: 'signed_unsent',
      historicalProofRefused: true,
    })
    await page.close()
    expect(fixture.sends()).toBe(0)
    expect(fixture.job()).toBe('pending_rpc')

    const resumed = await context.newPage()
    await fixture.open(resumed)
    expect(await resumed.evaluate(() => window.checkout.reopen())).toEqual({
      stage: 'signed_unsent',
      status: 'registered',
      attempts: 1,
      proofs: 0,
    })
    expect(fixture.sends()).toBe(0)
    await resumed.evaluate(() => window.checkout.resumeTwice())
    await expect.poll(fixture.sends).toBe(1)
    await resumed.close()

    const reopened = await context.newPage()
    await fixture.open(reopened)
    expect(await reopened.evaluate(() => window.checkout.reopen())).toEqual({
      stage: 'send_started',
      status: 'reconciling',
      attempts: 1,
      proofs: 0,
    })
    expect(await reopened.evaluate(() => window.checkout.cannotResume())).toBe(true)
    expect(fixture.job()).toBe('pending_rpc')
    expect(fixture.sends()).toBe(1)
  } finally {
    fixture.close()
  }
})

test('immutable export, comparison, failed report and pre-signed recut', async ({ page, context }) => {
  test.setTimeout(90000)
  await paidStudio(page)
  await page.getByLabel('Client brief JSON').setInputFiles('fixtures/briefs/a.json')
  await expect(page.getByLabel('Signed private WAV')).toBeEnabled()
  await page.getByLabel('Signed private WAV').setInputFiles('fixtures/masters/a.wav')
  const event = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download private WAV' }).click()
  const master = readFileSync(await (await event).path())
  expect(master.equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
  const client = await context.newPage()
  await reviewPage(client)
  await client
    .getByTestId('wav-a')
    .setInputFiles({ name: 'delivery.wav', mimeType: 'audio/wav', buffer: master })
  await client.getByTestId('wav-b').setInputFiles('fixtures/masters/b.wav')
  await outcome(client, 'a', 'Pass')
  await outcome(client, 'b', 'Fail')
  await expect(client.getByText('Identical audio')).toBeVisible()
  await client.getByTestId('brief').setInputFiles('fixtures/briefs/b.json')
  await outcome(client, 'a', 'Fail')
  await outcome(client, 'b', 'Pass')
  const pdf = client.waitForEvent('download')
  await client.getByTestId('pdf-a').click()
  expect(
    readFileSync(await (await pdf).path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-')
  await client.getByTestId('brief').setInputFiles('fixtures/briefs/a.json')
  await client.getByTestId('wav-a').setInputFiles('fixtures/masters/recut.wav')
  await outcome(client, 'a', 'Pass')
})

test('read-only replay verifies the genuine A purchase without a wallet or service', async ({
  context,
  page,
}, info) => {
  test.setTimeout(60_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    expect(await page.evaluate(() => window.checkout.replay())).toMatchObject({
      ledger: 6249523,
      txHash: '3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5',
    })
    expect(fixture.requests()).toBe(0)
    expect(fixture.sends()).toBe(0)
  } finally {
    fixture.close()
  }
})
