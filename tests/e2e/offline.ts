import { test as base, expect } from '@playwright/test'
import { startBrowserCoverage } from './browserCoverage'

export { expect }
export const test = base.extend<{ networkGuard: void; browserCoverage: void }>({
  browserCoverage: [async ({ browser, context, page }, use, testInfo) => {
    if (process.env.STEMPROOF_BROWSER_COVERAGE !== '1') {
      await use()
      return
    }
    const session = await startBrowserCoverage(browser, context, page, testInfo)
    try {
      await use()
    } finally {
      await session.stop()
    }
  }, { auto: true }],
  networkGuard: [async ({ context }, use) => {
    const attempts: string[] = []
    await context.route(/^https?:/i, route => {
      attempts.push(route.request().resourceType())
      return route.abort()
    })
    await context.routeWebSocket(/.*/, socket => {
      attempts.push('websocket')
      return socket.close()
    })
    await use()
    expect(attempts, 'unexpected network requests').toEqual([])
  }, { auto: true }],
})
