import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { resolve } from 'node:path'

export default defineConfig({
  base: './',
  envDir: false,
  resolve: { alias: { '@stemproof/generated': resolve(import.meta.dirname, '../../generated') } },
  plugins: [react(), tailwindcss()],
})
