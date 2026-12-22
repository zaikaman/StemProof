import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  testIgnore: ['**/live/**', '**/testnet/**', '**/*.live.*', '**/*.testnet.*'],
  forbidOnly: true,
  fullyParallel: true,
  use: {
    browserName: 'chromium',
    offline: true,
    serviceWorkers: 'block',
    launchOptions: { args: ['--allow-file-access-from-files'] },
  },
})
