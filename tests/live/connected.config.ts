import { defineConfig } from '@playwright/test'
export default defineConfig({
  testMatch: 'connected.spec.ts',
  workers: 1,
  retries: 0,
  reporter: 'line',
  use: { trace: 'off', screenshot: 'off', video: 'off' },
})
