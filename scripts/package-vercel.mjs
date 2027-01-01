import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const backend = URL.parse(process.env.WORKSPACE_API_ORIGIN ?? '')
if (!backend || backend.protocol !== 'https:' || backend.origin !== process.env.WORKSPACE_API_ORIGIN)
  throw Error('Set WORKSPACE_API_ORIGIN to the exact HTTPS backend origin without a trailing slash.')

const site = resolve(import.meta.dirname, '../dist/product/studio')
const output = resolve(import.meta.dirname, '../dist/vercel')
const vercelDir = resolve(output, '.vercel')
const buildOutput = resolve(vercelDir, 'output')
const staticDir = resolve(buildOutput, 'static')

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const rules = readFileSync(resolve(site, '_headers'), 'utf8')
  .trim()
  .split(/\r?\n\s*\r?\n/)

const headerRoutes = rules.map((rule) => {
  const [pattern, ...lines] = rule.split(/\r?\n/)
  if (!pattern.endsWith('/*') || !lines.length) throw Error('Unsupported site header rule')
  const prefix = pattern.slice(0, -1)
  const headers = {}
  for (const line of lines) {
    const match = line.trim().match(/^([\w-]+): (.+)$/)
    if (!match) throw Error('Invalid site header')
    let value = match[2]
    if (match[1] === 'Content-Security-Policy') {
      const additions = ['https://friendbot.stellar.org', backend.origin].filter(
        (origin) => !value.includes(origin),
      )
      if (additions.length) {
        value = value.replace(
          "connect-src 'self'",
          `connect-src 'self' ${additions.join(' ')}`,
        )
      }
    }
    headers[match[1]] = value
  }
  return {
    src: `^${escapeRegex(prefix)}(.*)$`,
    headers,
    continue: true,
  }
})

// Use Vercel Build Output API v3 directly so PCRE route matching applies security
// headers to directory-index hits (/ and /studio/) and overrides static MIME types.
const config = {
  version: 3,
  routes: [
    ...headerRoutes,
    // Only the backend knows whether a preview succeeded. Never stamp errors immutable.
    {
      src: '^/api/(?!v2/stems/[^/]+/(?:preview|audio)$|v3/stems/[^/]+/preview$).*$',
      headers: { 'Cache-Control': 'private, no-store' },
      continue: true,
    },
    {
      src: '^/api/v2/capabilities$',
      headers: { 'Cache-Control': 'no-store' },
      continue: true,
    },
    {
      src: '^/api/v3/capabilities$',
      headers: { 'Cache-Control': 'no-store' },
      continue: true,
    },
    {
      src: '^/studio$',
      status: 308,
      headers: { Location: '/studio/' },
    },
    { handle: 'filesystem' },
    { src: '^/v1/receipts/(.*)$', dest: `${backend.origin}/v1/receipts/$1` },
    { src: '^/api/v4/(.*)$', dest: `${backend.origin}/api/v4/$1` },
    { src: '^/api/v3/(.*)$', dest: `${backend.origin}/api/v3/$1` },
    { src: '^/api/v2/(.*)$', dest: `${backend.origin}/api/v2/$1` },
  ],
  overrides: {
    'integrations/browser.ts': {
      contentType: 'text/typescript; charset=utf-8',
    },
  },
}

// Keep CLI project linking (.vercel/project.json) across builds, but never retain old output.
mkdirSync(vercelDir, { recursive: true })
rmSync(buildOutput, { recursive: true, force: true })
rmSync(resolve(output, 'public'), { recursive: true, force: true })
rmSync(resolve(output, 'vercel.json'), { force: true })
mkdirSync(staticDir, { recursive: true })
cpSync(site, staticDir, { recursive: true, filter: (path) => path !== resolve(site, '_headers') })
const apiOriginMeta = `<meta name="stemproof-api-origin" content="${backend.origin}">`
for (const rel of ['index.html', 'studio/index.html']) {
  const htmlPath = resolve(staticDir, rel)
  if (!existsSync(htmlPath)) continue
  const html = readFileSync(htmlPath, 'utf8')
  if (html.includes('name="stemproof-api-origin"')) continue
  if (!/<head\b[^>]*>/i.test(html)) throw Error(`Missing <head> in ${rel}`)
  writeFileSync(htmlPath, html.replace(/<head\b[^>]*>/i, (tag) => `${tag}${apiOriginMeta}`))
}
if (!existsSync(resolve(staticDir, 'integrations/browser.ts'))) {
  delete config.overrides['integrations/browser.ts']
}
writeFileSync(resolve(buildOutput, 'config.json'), JSON.stringify(config, null, 2) + '\n')
