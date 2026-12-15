import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Script } from 'node:vm'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '../apps/verifier')
const dist = resolve(root, '../../dist')
const output = await build({
  mode: 'offline',
  root,
  envDir: false,
  publicDir: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    lib: { entry: resolve(root, 'src/main.tsx'), formats: ['iife'], name: 'StemProof' },
    cssCodeSplit: false,
    sourcemap: false,
    target: 'es2022',
    minify: true,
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
  throw Error('Verifier contains unresolved or external resources')
}
// Parsing as a classic script also catches any surviving module-only syntax.
new Script(script)
const hash = (data: string | Buffer) => createHash('sha256').update(data)
const csp = [
  "default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
  "worker-src blob:", "media-src blob:", "img-src data:", "font-src data:",
  "style-src 'unsafe-inline'", "script-src 'sha256-" + hash(script).digest('base64') + "' 'wasm-unsafe-eval'",
].join('; ')
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>StemProof — Music licensing</title><style>${css}</style></head>
<body><div id="root"></div><script>${script}</script></body></html>`
await mkdir(dist, { recursive: true })
await writeFile(resolve(dist,'verifier.html'),html)
const binary = await readFile(resolve(dist,'stemproof.exe'))
await writeFile(resolve(dist,'SHA256SUMS'),hash(html).digest('hex')+'  verifier.html\n'+hash(binary).digest('hex')+'  stemproof.exe\n')
console.log('Built dist/verifier.html, stemproof.exe and SHA256SUMS')
