import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => ({
  base: './',
  define: { 'import.meta.env.STEMPROOF_SITE': JSON.stringify(mode !== 'offline') },
  build: mode === 'offline' ? {} : {
    rolldownOptions: {
      input: {
        home: resolve(import.meta.dirname, 'index.html'),
        studio: resolve(import.meta.dirname, 'studio/index.html'),
      },
    },
  },
  worker: { format: 'iife' },
  resolve: {
    alias: {
      '@stemproof/generated': resolve(import.meta.dirname, '../../generated'),
      '@stemproof/studio-host': resolve(
        import.meta.dirname,
        mode === 'offline' ? 'src/noStudio.ts' : '../studio/src/HostEntry.tsx',
      ),
    },
  },
  plugins: [react(), tailwindcss()],
}))
