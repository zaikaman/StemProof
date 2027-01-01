import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { resolve } from 'node:path'

export default defineConfig(({ mode }) => ({
  base: './',
  envDir: false,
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
    },
  },
  plugins: [react(), tailwindcss()],
  build: process.env.STEMPROOF_COVERAGE ? { sourcemap: 'inline' as const, minify: false } : {},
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
