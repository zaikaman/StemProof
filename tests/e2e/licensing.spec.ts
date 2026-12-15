import { test, expect } from './offline'
import { checkoutFixture } from './checkout/fixture'

test('revised quotes, wallet refusal and two browser interruptions allow one simulated send', async ({ context, page }, info) => {
  test.setTimeout(90_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    const before = await page.evaluate(() => window.checkout.approveAndInterrupt())
    expect(before).toEqual({
      staleRefused: true, walletRefused: true, signed: 3,
      approvals: 1, stage: 'signed_unsent', status: 'signed_unsent', historicalProofRefused: true,
    })
    await page.close()
    expect(fixture.sends()).toBe(0)
    expect(fixture.job()).toBe('pending_rpc')

    const resumed = await context.newPage()
    await fixture.open(resumed)
    expect(await resumed.evaluate(() => window.checkout.reopen())).toEqual({
      stage: 'signed_unsent', status: 'registered', attempts: 1, proofs: 0,
    })
    expect(fixture.sends()).toBe(0)
    await resumed.evaluate(() => window.checkout.resumeTwice())
    await expect.poll(fixture.sends).toBe(1)
    await resumed.close()

    const reopened = await context.newPage()
    await fixture.open(reopened)
    expect(await reopened.evaluate(() => window.checkout.reopen())).toEqual({
      stage: 'send_started', status: 'reconciling', attempts: 1, proofs: 0,
    })
    expect(await reopened.evaluate(() => window.checkout.cannotResume())).toBe(true)
    expect(fixture.job()).toBe('pending_rpc')
    expect(fixture.sends()).toBe(1)
  } finally {
    fixture.close()
  }
})

test('read-only replay verifies the genuine A purchase without a wallet or service', async ({ context, page }, info) => {
  test.setTimeout(60_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    expect(await page.evaluate(() => window.checkout.replay())).toMatchObject({
      ledger: 6249523, txHash: '3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5',
    })
    expect(fixture.requests()).toBe(0)
    expect(fixture.sends()).toBe(0)
  } finally {
    fixture.close()
  }
})
