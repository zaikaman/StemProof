import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'

test('the verifier has no wallet, storage or RPC package dependencies', () => {
  const manifest = JSON.parse(readFileSync('apps/verifier/package.json', 'utf8'))
  expect(Object.keys(manifest.dependencies).sort()).toEqual([
    '@pdf-lib/fontkit', '@stemproof/ui', 'pdf-lib', 'react', 'react-dom',
  ])
})
