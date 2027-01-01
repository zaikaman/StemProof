import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

const shared = {
  setupFiles: ['./tests/setup/offline.ts', './tests/setup/wasmCoverage.ts'],
  exclude: ['**/node_modules/**', '**/dist/**', '**/live/**', '**/testnet/**', '**/*.live.*', '**/*.testnet.*'],
  isolate: true,
}

export default defineConfig({
  envDir: false,
  plugins: [react()],
  resolve: { alias: {
    '@stemproof/ui': resolve('packages/ui/src'),
    '@stemproof/stellar': resolve('packages/stellar/src'),
    '@stemproof/generated': resolve('generated'),
    '@stemproof/verify': resolve('sdk/index.js'),
    '@stemproof/preview-audio': resolve('packages/ui/src/preview/assetsSite.ts'),
    '@stemproof/wasm-source': resolve('packages/ui/src/wasmSite.ts'),
    '@stemproof/pdf-cjk-font': resolve('packages/ui/src/pdfCjkFont.ts'),
    '@stemproof/session-image': resolve('apps/verifier/src/landing/sessionImageSite.ts'),
    '@stemproof/demo-fixtures': resolve('apps/studio/src/demo/Fixtures.ts'),
    '@stemproof/studio-host': resolve('apps/studio/src/HostEntry.tsx'),
  } },
  test: {
    allowOnly: false,
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      include: [
        'apps/*/src/**/*.{ts,tsx}',
        'packages/*/src/**/*.{ts,tsx}',
        'sdk/**/*.{ts,mjs}',
      ],
      exclude: [
        '**/*.test.*',
        '**/dist/**',
        '**/node_modules/**',
        '**/*.d.ts',
        '**/migrations/**',
        'sdk/index.js',
      ],
      reporter: ['text-summary', 'json-summary'],
      ...(process.env.STEMPROOF_SHARDED_COVERAGE === '1' ? {} : {
        thresholds: {
          // Unit-only regression floor from the 22 December 2026 run (607 tests).
          // Overall targets are enforced on merged unit and browser coverage by
          // scripts/coverage-merge.mjs.
          lines: 80,
          statements: 78,
          branches: 69,
          functions: 78,
          'apps/studio/src/orders/money.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
          'apps/studio/src/dashboard/payouts.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
          'apps/studio/src/recut/cut.ts': { lines: 100, statements: 100, branches: 100, functions: 100 },
          'apps/studio/src/catalog/brief.ts': { lines: 90, statements: 90, branches: 90, functions: 100 },
          'apps/studio/src/catalog/compatibility.ts': { lines: 95, statements: 90, branches: 85, functions: 100 },
          'apps/studio/src/catalog/editions.ts': { lines: 95, statements: 90, branches: 95, functions: 90 },
          'apps/studio/src/recut/open.ts': { lines: 100, statements: 95, branches: 95, functions: 100 },
        },
      }),
    },
    projects: [
      { extends: true, test: { ...shared, name: 'signing', include: [
        '{apps/studio,packages/stellar,tests/signing,tests/recovery}/**/*.test.{ts,tsx}',
      ] } },
      { extends: true, test: { ...shared, name: 'service', include: [
        '{apps/receipt-service,tests/service}/**/*.test.{ts,tsx}',
        'apps/workspace-service/test/agentPay.test.ts',
        'apps/workspace-service/test/permissions.test.ts',
      ] } },
      { extends: true, test: { ...shared, name: 'replay',
        include: ['{apps,packages,tests}/**/*.test.{ts,tsx}'],
        exclude: [...shared.exclude, '{apps/studio,packages/stellar,tests/signing,tests/recovery,apps/receipt-service,apps/workspace-service/test,tests/service}/**'],
      } },
    ],
  },
})
