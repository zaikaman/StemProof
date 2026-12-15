import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

const shared = {
  setupFiles: ['./tests/setup/offline.ts'],
  exclude: ['**/node_modules/**', '**/dist/**', '**/live/**', '**/testnet/**', '**/*.live.*', '**/*.testnet.*'],
  isolate: true,
}

export default defineConfig({
  envDir: false,
  resolve: { alias: {
    '@stemproof/ui': resolve('packages/ui/src'),
    '@stemproof/stellar': resolve('packages/stellar/src'),
    '@stemproof/generated': resolve('generated'),
  } },
  test: {
    allowOnly: false,
    projects: [
      { extends: true, test: { ...shared, name: 'signing', include: [
        '{apps/studio,packages/stellar,tests/signing,tests/recovery}/**/*.test.{ts,tsx}',
      ] } },
      { extends: true, test: { ...shared, name: 'service', include: [
        '{apps/receipt-service,tests/service}/**/*.test.{ts,tsx}',
      ] } },
      { extends: true, test: { ...shared, name: 'replay',
        include: ['{apps,packages,tests}/**/*.test.{ts,tsx}'],
        exclude: [...shared.exclude, '{apps/studio,packages/stellar,tests/signing,tests/recovery,apps/receipt-service,apps/workspace-service/test,tests/service}/**'],
      } },
    ],
  },
})
