import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { resolve } from 'node:path'

export default defineConfig({
  base: './',
  envDir: false,
  resolve: { alias: { '@stemproof/generated': resolve(import.meta.dirname, '../../generated') } },
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/v1/receipts': {target:process.env.WORKSPACE_API_ORIGIN || 'http://127.0.0.1:8788',changeOrigin:false},
      '/api': {
        target: process.env.WORKSPACE_API_ORIGIN || 'http://127.0.0.1:8788',
        changeOrigin: false,
      },
    },
  },
})
