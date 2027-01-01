import { exampleSource } from '../../scripts/example-source.ts'
import { existsSync, readFile, readFileSync } from 'node:fs'
import { hash } from 'node:crypto'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { browserNotices } from '../../scripts/browser-notices.ts'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const examples: Plugin = {
  name: 'stemproof-example-files',
  apply: 'serve',
  configureServer(server) {
    const paths = new Set<string>(
      JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scripts/example-files.json'), 'utf8')),
    )
    server.middlewares.use('/examples', (request, response, next) => {
      const path = request.url?.slice(1)
      if (!path || !paths.has(path)) return next()
      readFile(resolve(import.meta.dirname, '../../fixtures', exampleSource(path)), (error, data) => {
        if (error) return next(error)
        response.setHeader('Content-Type', path.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream')
        response.end(data)
      })
    })
  },
}

const devDownloads: Plugin = {
  name: 'stemproof-dev-downloads',
  apply: 'serve',
  configureServer(server) {
    const allowed = new Set([
      'verifier.html',
      'studio-offline.html',
      'stemproof.exe',
      'SHA256SUMS',
      'EXAMPLE-SHA256SUMS',
    ])
    server.middlewares.use('/integrations', (request, response, next) => {
      const name = request.url?.slice(1)
      if (!name || !['verify.tgz','SHA256SUMS','intake.mjs','cli.mjs','browser.ts','receiver.mjs'].includes(name)) return next()
      readFile(resolve(import.meta.dirname, '../../dist/integrations', name), (error, data) => {
        if (error) return next(error)
        if (name === 'browser.ts') response.setHeader('Content-Type', 'text/typescript; charset=utf-8')
        response.setHeader('Content-Disposition', `attachment; filename="${name}"`)
        response.end(data)
      })
    })
    server.middlewares.use('/downloads', (request, response, next) => {
      const name = ((request.url ?? '').split('?')[0] ?? '').replace(/^\/+/, '')
      if (!name || !allowed.has(name)) return next()
      if (name === 'EXAMPLE-SHA256SUMS') {
        const paths: string[] = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scripts/example-files.json'), 'utf8'))
        const lines = paths.sort().map(path => {
          const file = path.startsWith('receipts/') ? 'proof-' + path.split('/')[1] + '.json' : path.split('/').at(-1)
          return hash('sha256', readFileSync(resolve(import.meta.dirname, '../../fixtures', exampleSource(path)))) + '  ' + file
        })
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end(lines.join('\n') + '\n')
        return
      }
      const candidates = [
        resolve(import.meta.dirname, '../../dist', name),
        resolve(import.meta.dirname, '../../dist/product/studio/downloads', name),
      ]
      const target = candidates.find((candidate) => existsSync(candidate))
      if (!target) {
        response.statusCode = 404
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end(
          `Missing ${name}. Run pnpm build or node scripts/build-offline.ts --verifier-only first.`,
        )
        return
      }
      readFile(target, (error, data) => {
        if (error) return next(error)
        response.setHeader(
          'Content-Type',
          name.endsWith('.html')
            ? 'text/html; charset=utf-8'
            : name.endsWith('.exe')
              ? 'application/octet-stream'
              : 'text/plain; charset=utf-8',
        )
        response.setHeader('Content-Disposition', `attachment; filename="${name}"`)
        response.setHeader('Cache-Control', 'no-store')
        response.end(data)
      })
    })
  },
}

const notices = browserNotices('site', resolve(import.meta.dirname, '../../target/notices'))

export default defineConfig(({ mode }) => ({
  base: './',
  envDir: false,
  define: { 'import.meta.env.STEMPROOF_SITE': JSON.stringify(mode !== 'offline') },
  build: {
    ...(mode === 'offline'
      ? {}
      : {
          rolldownOptions: {
            input: {
              home: resolve(import.meta.dirname, 'index.html'),
              studio: resolve(import.meta.dirname, 'studio/index.html'),
            },
          },
        }),
    ...(process.env.STEMPROOF_COVERAGE ? { sourcemap: 'inline' as const, minify: false } : {}),
  },
  worker: { format: 'iife', ...(mode === 'offline' ? {} : { plugins: notices.workers }) },
  resolve: {
    alias: {
      '@stemproof/generated': resolve(import.meta.dirname, '../../generated'),
      '@stemproof/wasm-source': resolve(
        import.meta.dirname,
        mode === 'offline' ? '../../packages/ui/src/wasmOffline.ts' : '../../packages/ui/src/wasmSite.ts',
      ),
      '@stemproof/pdf-cjk-font': resolve(
        import.meta.dirname,
        mode === 'offline' ? '../../packages/ui/src/pdfCjkFontOffline.ts' : '../../packages/ui/src/pdfCjkFont.ts',
      ),
      '@stemproof/preview-audio': resolve(
        import.meta.dirname,
        mode === 'offline'
          ? '../../packages/ui/src/preview/assetsOffline.ts'
          : '../../packages/ui/src/preview/assetsSite.ts',
      ),
      '@stemproof/session-image': resolve(
        import.meta.dirname,
        mode === 'offline'
          ? 'src/landing/sessionImageOffline.ts'
          : 'src/landing/sessionImageSite.ts',
      ),
      '@stemproof/demo-fixtures': resolve(
        import.meta.dirname,
        mode === 'offline' ? 'src/noStudio.ts' : '../studio/src/demo/Fixtures.ts',
      ),
      '@stemproof/studio-host': resolve(
        import.meta.dirname,
        mode === 'offline' ? 'src/noStudio.ts' : '../studio/src/HostEntry.tsx',
      ),
    },
  },
  plugins: [react(), tailwindcss(), examples, devDownloads, mode !== 'offline' && notices.main],
  server: {
    proxy: {
      '/v1/receipts': {target:process.env.WORKSPACE_API_ORIGIN || 'http://127.0.0.1:8788',changeOrigin:false},
      '/api': {
        target: process.env.WORKSPACE_API_ORIGIN || 'http://127.0.0.1:8788',
        changeOrigin: false,
      },
    },
  },
}))
