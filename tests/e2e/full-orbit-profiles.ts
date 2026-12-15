import type { Browser, BrowserContext, Page } from '@playwright/test'
import { pathToFileURL } from 'node:url'

const roles = ['producer', 'musician', 'reviewer', 'editor', 'client'] as const
type Role = typeof roles[number]
type Mode = { offline: true } | { offline: false; approvedOrigin: string }

// Fresh contexts do not inherit the runner's storage, video, HAR or trace settings.
// Connected callers supply only an approved origin and authenticate inside each page.
export async function withProfiles(
  browser: Browser,
  mode: Mode,
  run: (pages: Record<Role, Page>, home: string) => Promise<void>,
) {
  const contexts: BrowserContext[] = []
  const attempts: string[] = []
  const pages = {} as Record<Role, Page>
  const home = mode.offline ? pathToFileURL('dist/product/studio/index.html').href : mode.approvedOrigin
  if (!mode.offline && (!home.startsWith('https://') || new URL(home).origin !== home))
    throw Error('Expected an approved HTTPS origin without credentials or paths')
  try {
    for (const role of roles) {
      const context = await browser.newContext({ offline: mode.offline, serviceWorkers: 'block' })
      contexts.push(context)
      if (mode.offline) {
        await context.route(/^https?:/i, route => {
          attempts.push(role)
          return route.abort()
        })
        await context.routeWebSocket(/.*/, socket => {
          attempts.push(role)
          return socket.close()
        })
      }
      pages[role] = await context.newPage()
    }
    await run(pages, home)
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
  if (attempts.length) throw Error('Unexpected network access by ' + attempts.join(', '))
}
