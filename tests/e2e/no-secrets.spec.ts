import { test, expect } from './offline'
import { checkoutFixture } from './checkout/fixture'

test('canaries stay out of public XDR, collector requests and logs, and private exports contain only their intended fields', async ({ page, context }, info) => {
  test.setTimeout(90_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    await page.evaluate(() => window.checkout.approveAndInterrupt())
    expect(await page.evaluate(() => window.checkout.inventory())).toEqual({
      publicClean: true, journalClean: true, privateTermsPreserved: true,
      files: 1, fields: ['attempts', 'privateTerms', 'profile', 'purchase', 'schema'],
    })
    expect(fixture.requests()).toBe(1)
    expect(fixture.publicClean()).toBe(true)
    expect(fixture.sends()).toBe(0)
  } finally {
    fixture.close()
  }
})
