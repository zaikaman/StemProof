import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const backend = URL.parse(process.env.WORKSPACE_API_ORIGIN ?? '')
if (!backend || backend.protocol !== 'https:' || backend.origin !== process.env.WORKSPACE_API_ORIGIN)
  throw Error('Set WORKSPACE_API_ORIGIN to the exact HTTPS backend origin without a trailing slash.')

const site = resolve(import.meta.dirname, '../dist/product/studio')
const output = resolve(import.meta.dirname, '../dist/vercel')
const rules = readFileSync(resolve(site, '_headers'), 'utf8').trim().split(/\r?\n\s*\r?\n/)
const headers = rules.map(rule => {
  const [pattern, ...lines] = rule.split(/\r?\n/)
  if (!pattern.endsWith('/*') || !lines.length) throw Error('Unsupported site header rule')
  return {
    source: pattern.replace('/*', '/:path*'),
    headers: lines.map(line => {
      const match = line.trim().match(/^([\w-]+): (.+)$/)
      if (!match) throw Error('Invalid site header')
      return { key: match[1], value: match[2] }
    }),
  }
})
headers.push({ source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] })
const config = {
  framework: null,
  buildCommand: null,
  installCommand: null,
  outputDirectory: 'public',
  headers,
  redirects: [{ source: '/studio', destination: '/studio/', permanent: true }],
  rewrites: ['v1', 'v2'].map(version => {
    const source = '/api/' + version + '/:path*'
    return { source, destination: backend.origin + source }
  }),
}

// Keep CLI project linking across builds, but never retain old public files.
mkdirSync(output, { recursive: true })
const assets = resolve(output, 'public')
rmSync(assets, { recursive: true, force: true })
cpSync(site, assets, { recursive: true, filter: path => path !== resolve(site, '_headers') })
writeFileSync(resolve(output, 'vercel.json'), JSON.stringify(config, null, 2) + '\n')
