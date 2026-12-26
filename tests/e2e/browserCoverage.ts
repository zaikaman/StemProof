import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'

const SCOPED = /(?:^|\/)(?:(?:apps|packages|sdk)\/|(?:studio|verifier|workspace-service|receipt-service)\/src\/|src\/)/
const root = resolve('target/browser-coverage')
const rawDir = resolve(root, 'raw')
const scriptsDir = resolve(root, 'scripts')
// A test server can reuse a URL for different bundles, including /entry.js.
const scopedCache = new Map<string, boolean>()

type FunctionRange = { startOffset: number; endOffset: number; count: number }
type FunctionCoverage = { functionName: string; ranges: FunctionRange[]; isBlockCoverage: boolean }
type RawEntry = { key: string; url: string; functions: FunctionCoverage[] }
type TrackedPage = { page: Page; started: Promise<void> }

function inlineMap(source: string): { sources?: unknown[] } | undefined {
  const marker = source.lastIndexOf('sourceMappingURL=')
  if (marker < 0) return undefined
  const raw = source.slice(marker + 'sourceMappingURL='.length).trim()
  if (!raw.startsWith('data:')) return undefined
  try {
    const encoded = raw.slice(raw.indexOf(',') + 1)
    return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as { sources?: unknown[] }
  } catch {
    return undefined
  }
}

function isScoped(source: string) {
  const map = inlineMap(source)
  return Boolean((map?.sources ?? []).some((item) => {
    if (typeof item !== 'string') return false
    const source = item.replaceAll('\\', '/')
    return !source.includes('node_modules/') && SCOPED.test(source)
  }))
}

function writeCache(key: string, source: string) {
  mkdirSync(scriptsDir, { recursive: true })
  const target = resolve(scriptsDir, key + '.js')
  if (existsSync(target)) return
  const temporary = target + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp'
  writeFileSync(temporary, source)
  try {
    renameSync(temporary, target)
  } catch (error) {
    // Another worker wrote the same immutable script first.
    if (!existsSync(target)) throw error
  }
}

async function stopPage(tracked: TrackedPage, testInfo: TestInfo, index: number) {
  let entries: Awaited<ReturnType<Page['coverage']['stopJSCoverage']>>
  try {
    await tracked.started
    entries = await tracked.page.coverage.stopJSCoverage()
  } catch {
    return
  }
  const raw: RawEntry[] = []
  for (const entry of entries) {
    if (!entry.source || !entry.functions.length) continue
    const url = entry.url || tracked.page.url()
    if (!url || url === 'about:blank') continue
    const key = createHash('sha256').update(entry.source).digest('hex')
    let scoped = scopedCache.get(key)
    if (scoped === undefined) {
      scoped = isScoped(entry.source)
      if (scoped) writeCache(key, entry.source)
      scopedCache.set(key, scoped)
    }
    if (!scoped) continue
    raw.push({ key, url, functions: entry.functions })
  }
  if (!raw.length) return
  mkdirSync(rawDir, { recursive: true })
  const safe = (testInfo.testId || testInfo.title).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  const file = resolve(rawDir, process.pid + '-' + safe + '-' + testInfo.retry + '-' + index + '.json')
  writeFileSync(file, JSON.stringify(raw))
}

export async function startBrowserCoverage(browser: Browser, context: BrowserContext, page: Page, testInfo: TestInfo) {
  const pages: TrackedPage[] = []
  const pending = new WeakMap<Page, Promise<void>>()
  const recorded = new Set<Page>()
  async function collect(owner?: BrowserContext) {
    for (const [index, tracked] of pages.entries()) {
      if (recorded.has(tracked.page) || (owner && tracked.page.context() !== owner)) continue
      recorded.add(tracked.page)
      await stopPage(tracked, testInfo, index)
    }
  }
  const track = (target: Page) => {
    const existing = pending.get(target)
    if (existing) return existing
    const started = target.coverage.startJSCoverage({ reportAnonymousScripts: true, resetOnNavigation: false })
    pending.set(target, started)
    pages.push({ page: target, started })
    return started
  }
  await track(page)
  context.on('page', (target) => {
    void track(target)
  })
  const originalContextNewPage = context.newPage.bind(context)
  const originalBrowserNewContext = browser.newContext.bind(browser)
  type ContextNewPage = (...args: Parameters<BrowserContext['newPage']>) => ReturnType<BrowserContext['newPage']>
  type BrowserNewContext = (...args: Parameters<Browser['newContext']>) => ReturnType<Browser['newContext']>
  const contextNewPage: ContextNewPage = async (...args) => {
    const target = await originalContextNewPage(...args)
    await track(target)
    return target
  }
  const browserNewContext: BrowserNewContext = async (...args) => {
    const created = await originalBrowserNewContext(...args)
    created.on('page', (target) => {
      void track(target)
    })
    // Two-wallet tests close the other party's session before fixture teardown.
    // Chromium discards that page's execution data when the context closes.
    const close = created.close.bind(created)
    created.close = async (options) => {
      try {
        await collect(created)
      } finally {
        await close(options)
      }
    }
    return created
  }
  context.newPage = contextNewPage
  browser.newContext = browserNewContext
  return {
    async stop() {
      context.newPage = originalContextNewPage
      browser.newContext = originalBrowserNewContext
      await collect()
    },
  }
}
