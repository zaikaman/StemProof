import { test as base, expect } from '@playwright/test'

export { expect }
export const test = base.extend<{ networkGuard: void }>({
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
