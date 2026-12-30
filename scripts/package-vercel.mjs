import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const backend = URL.parse(process.env.WORKSPACE_API_ORIGIN ?? '')
if (!backend || backend.protocol !== 'https:' || backend.origin !== process.env.WORKSPACE_API_ORIGIN)
  throw Error('Set WORKSPACE_API_ORIGIN to the exact HTTPS backend origin without a trailing slash.')

const site = resolve(import.meta.dirname, '../dist/product/studio')
const output = resolve(import.meta.dirname, '../dist/vercel')
const rules = readFileSync(resolve(site, '_headers'), 'utf8')
  .trim()
  .split(/\r?\n\s*\r?\n/)
const headers = rules.map((rule) => {
  const [pattern, ...lines] = rule.split(/\r?\n/)
  if (!pattern.endsWith('/*') || !lines.length) throw Error('Unsupported site header rule')
  return {
    source: pattern.replace('/*', '/:path*'),
    headers: lines.map((line) => {
      const match = line.trim().match(/^([\w-]+): (.+)$/)
      if (!match) throw Error('Invalid site header')
      return { key: match[1], value: match[2] }
    }),
  }
})
for (const rule of headers) {
  for (const header of rule.headers) {
    if (
      header.key === 'Content-Security-Policy' &&
      !header.value.includes('https://friendbot.stellar.org')
    )
      header.value = header.value.replace(
        "connect-src 'self'",
        "connect-src 'self' https://friendbot.stellar.org",
      )
  }
}
headers.push(
  // Only the backend knows whether a preview succeeded. Never stamp errors immutable.
  { source: '/api/:path((?!v2/stems/[^/]+/(?:preview|audio)$|v3/stems/[^/]+/preview$).*)', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
  { source: '/api/v2/capabilities', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
  { source: '/api/v3/capabilities', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
)
const config = {
  framework: null,
  buildCommand: null,
  installCommand: null,
  outputDirectory: 'public',
  headers,
  redirects: [{ source: '/studio', destination: '/studio/', permanent: true }],
  rewrites: [
    {source:'/v1/receipts/:path*',destination:backend.origin+'/v1/receipts/:path*'},
    {source:'/api/v4/:path*',destination:backend.origin+'/api/v4/:path*'},
    {source:'/api/v3/:path*',destination:backend.origin+'/api/v3/:path*'},
    {source:'/api/v2/:path*',destination:backend.origin+'/api/v2/:path*'},
  ],
}

// Keep CLI project linking across builds, but never retain old public files.
mkdirSync(output, { recursive: true })
const assets = resolve(output, 'public')
rmSync(assets, { recursive: true, force: true })
cpSync(site, assets, { recursive: true, filter: (path) => path !== resolve(site, '_headers') })
writeFileSync(resolve(output, 'vercel.json'), JSON.stringify(config, null, 2) + '\n')
