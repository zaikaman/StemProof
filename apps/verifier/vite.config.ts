import { readFile, readFileSync } from 'node:fs'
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
      readFile(resolve(import.meta.dirname, '../../fixtures', path), (error, data) => {
        if (error) return next(error)
        response.setHeader('Content-Type', path.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream')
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
  build:
    mode === 'offline'
      ? {}
      : {
          rolldownOptions: {
            input: {
              home: resolve(import.meta.dirname, 'index.html'),
              studio: resolve(import.meta.dirname, 'studio/index.html'),
            },
          },
        },
  worker: { format: 'iife', ...(mode === 'offline' ? {} : { plugins: notices.workers }) },
  resolve: {
    alias: {
      '@stemproof/generated': resolve(import.meta.dirname, '../../generated'),
      '@stemproof/wasm-source': resolve(
        import.meta.dirname,
        mode === 'offline' ? '../../packages/ui/src/wasmOffline.ts' : '../../packages/ui/src/wasmSite.ts',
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
  plugins: [react(), tailwindcss(), examples, mode !== 'offline' && notices.main],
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
