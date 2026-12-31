import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Script } from 'node:vm'
import { build, type Plugin } from 'vite'
import { browserNotices } from './browser-notices.ts'

const dist = resolve(import.meta.dirname, '../dist')
const hash = (data: string | Buffer) => createHash('sha256').update(data)
function guard(): Plugin {
  return {
    name: 'offline-module-boundary',
    moduleParsed(module) {
      const path = module.id.replaceAll('\\', '/')
      if (/wallet|dexie|analytics|telemetry|@stellar\/|\/rpc[./]|\/receipt-service\/|\/studio\/src\/(receipts|orders)\/(?!money\.ts$)/i.test(path) ||
          (path.includes('/packages/stellar/src/') && !path.endsWith('/identity.ts'))) {
        throw Error('Unexpected dependency in offline module graph: ' + path)
      }
    },
  }
}

async function bundle(app: string, entry: string, title: string) {
  const root = resolve(import.meta.dirname, '../apps', app)
  const notices = browserNotices(app, resolve(dist, '../target/notices'))
  const output = await build({
    mode: 'offline',
    root,
    envDir: false,
    publicDir: false,
    plugins: [guard(), notices.main],
    worker: { format: 'iife', plugins: () => [guard(), ...notices.workers()] },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      lib: { entry: resolve(root, entry), formats: ['iife'], name: 'StemProof' },
      cssCodeSplit: false,
      sourcemap: process.env.STEMPROOF_COVERAGE ? 'inline' : false,
      target: 'es2022',
      minify: !process.env.STEMPROOF_COVERAGE,
    },
  })
  let script = ''
  let css = ''
  for (const result of [output].flat()) {
    if (!('output' in result)) throw Error('Unexpected build watcher')
    for (const file of result.output) {
      if (file.type === 'chunk' && file.isEntry && !file.imports.length && !file.dynamicImports.length && !script) {
        script = file.code.replaceAll(/<\/script/gi, '<\\/script').replaceAll('\r\n','\n')
      } else if (file.type === 'asset' && file.fileName.endsWith('.css')) {
        css += file.source.toString()
      } else throw Error('Unbundled resource: ' + file.fileName)
    }
  }
  if (!script || !css || /@import|url\(\s*["']?(?!data:|["'])/i.test(css) ||
      /\bimport\s*\(|(?:fetch|importScripts)\(["']https?:|<script [^>]*src=/i.test(script)) {
    throw Error('Offline bundle contains unresolved or external resources')
  }
  // Parsing as a classic script also catches any surviving module-only syntax.
  new Script(script)
  const csp = [
    "default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
    "worker-src blob:", "media-src blob:", "img-src data:", "font-src data:",
    "style-src 'unsafe-inline'", "script-src 'sha256-" + hash(script).digest('base64') + "' 'wasm-unsafe-eval'",
  ].join('; ')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>StemProof — ${title}</title><style>${css}</style></head>
  <body><div id="root"></div><script>${script}</script></body></html>`
  return html
}

const verifierOnly = process.argv.includes('--verifier-only')
const htmlOnly = process.argv.includes('--html-only')
const sumsOnly = process.argv.includes('--sums-only')
const wasm = await readFile(resolve(dist, '../generated/stemproof_bg.wasm'))
if (wasm.length > 3 * 1024 * 1024) throw Error('Verifier exceeds the 3 MiB WASM budget')
const exported = new Set(WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map(e => e.name))
for (const name of ['review', 'verifyInlineLicenseGrant', 'reviewConfidential', 'reviewCompliance']) {
  if (!exported.has(name)) throw Error('Missing offline verifier export: ' + name)
}
const cliName = process.platform === 'win32' ? 'stemproof.exe' : 'stemproof'
await mkdir(dist, { recursive: true })
if (verifierOnly) {
  const verifier = await bundle('verifier', 'src/offline-entry.tsx', 'Offline verifier')
  await writeFile(resolve(dist, 'verifier.html'), verifier)
  console.log('Built dist/verifier.html')
} else if (htmlOnly) {
  const [verifier, studio] = await Promise.all([
    bundle('verifier', 'src/offline-entry.tsx', 'Offline verifier'),
    bundle('studio', 'src/offline-entry.tsx', 'Offline studio'),
  ])
  await Promise.all([
    writeFile(resolve(dist, 'verifier.html'), verifier),
    writeFile(resolve(dist, 'studio-offline.html'), studio),
  ])
  console.log('Built dist/verifier.html and dist/studio-offline.html')
} else if (sumsOnly) {
  const [verifier, studio, binary] = await Promise.all([
    readFile(resolve(dist, 'verifier.html')),
    readFile(resolve(dist, 'studio-offline.html')),
    readFile(resolve(dist, cliName)),
  ])
  const checksums = [
    [hash(verifier), 'verifier.html'], [hash(studio), 'studio-offline.html'], [hash(binary), cliName],
  ] as const
  await writeFile(resolve(dist, 'SHA256SUMS'), checksums.map(([digest, name]) => digest.digest('hex') + '  ' + name + '\n').join(''))
  console.log('Wrote dist/SHA256SUMS')
} else {
  const [verifier, studio, binary] = await Promise.all([
    bundle('verifier', 'src/offline-entry.tsx', 'Offline verifier'),
    bundle('studio', 'src/offline-entry.tsx', 'Offline studio'),
    readFile(resolve(dist, cliName)),
  ])
  await Promise.all([
    writeFile(resolve(dist, 'verifier.html'), verifier),
    writeFile(resolve(dist, 'studio-offline.html'), studio),
  ])
  const checksums = [
    [hash(verifier), 'verifier.html'], [hash(studio), 'studio-offline.html'], [hash(binary), cliName],
  ] as const
  await writeFile(resolve(dist, 'SHA256SUMS'), checksums.map(([digest, name]) => digest.digest('hex') + '  ' + name + '\n').join(''))
  console.log(`Built dist/verifier.html, studio-offline.html, ${cliName} and SHA256SUMS`)
}
