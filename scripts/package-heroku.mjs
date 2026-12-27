import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { checksum as clapChecksum } from '../apps/studio/src/supervisor/clap.ts'
import { sha256File } from './fetch-clap-encoder.mjs'

const root = resolve(import.meta.dirname, '..')
const output = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'dist/heroku')

const requiredPaths = [
  'Procfile',
  '.env.example',
  'apps/workspace-service/certs',
  'apps/workspace-service/src',
  'apps/workspace-service/config.test.mjs',
  'apps/workspace-service/catalog-bundle.test.mjs',
  'apps/workspace-service/encoder-bundle.test.mjs',
  'apps/receipt-service/src',
  'apps/studio/src/supervisor/clap.ts',
  'apps/studio/src/catalog/fft.ts',
  'packages/protocolLimits.ts',
  'packages/stellar/src',
  'packages/ui/src/receipt.ts',
  'generated/stemproof.js',
  'generated/stemproof_bg.wasm',
  'fixtures/audio',
  'fixtures/catalog.json',
  'fixtures/catalog-signatures.json',
  'fixtures/arrangement-catalog.json',
  'fixtures/arrangement-catalog-additions.json',
  'fixtures/arrangement-catalog-v4.json',
  'fixtures/receipts/arrangement/policy.json',
  'fixtures/receipts/upstream/LICENSE',
  'fixtures/trust/validators.toml',
  'fixtures/trust/policy.json',
  'fixtures/trust/v4-policy.json',
  'fixtures/confidential/zk-policy.json',
]

rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

for (const rel of requiredPaths) {
  const src = resolve(root, rel)
  if (!existsSync(src)) {
    throw new Error(`Missing required Heroku backend path: ${rel}`)
  }
  const dest = resolve(output, rel)
  mkdirSync(dirname(dest), { recursive: true })
  cpSync(src, dest, { recursive: true })
}

for (const name of ['capture', 'recover']) {
  const file = resolve(output, 'apps/receipt-service/src/' + name + '.ts')
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '@stemproof/stellar/reconstruct',
      '../../../packages/stellar/src/reconstruct.ts',
    ),
  )
}
const clapSource = process.env.CLAP_ENCODER
  ? resolve(process.env.CLAP_ENCODER)
  : resolve(root, 'target/clap', clapChecksum)
if (!existsSync(clapSource) || !statSync(clapSource).isFile()) {
  throw new Error(
    `Missing CLAP encoder at ${clapSource}. Set CLAP_ENCODER or run node scripts/fetch-clap-encoder.mjs`,
  )
}
const clapActual = await sha256File(clapSource)
if (clapActual !== clapChecksum) {
  throw new Error(`Invalid CLAP encoder checksum: expected ${clapChecksum}, got ${clapActual}`)
}
const clapDest = resolve(output, 'target/clap', clapChecksum)
mkdirSync(dirname(clapDest), { recursive: true })
cpSync(clapSource, clapDest)

if (process.env.EXNODE_LINUX) {
  const { createHash } = await import('node:crypto')
  const binary = readFileSync(process.env.EXNODE_LINUX)
  if (
    createHash('sha256').update(binary).digest('hex') !==
    '5edf58e46f59420819d81c8ae88da04164f3fddcf8c60359182efd487c5a8186'
  )
    throw Error('Invalid Linux exnode')
  mkdirSync(resolve(output, 'bin'), { recursive: true })
  writeFileSync(resolve(output, 'bin/exnode'), binary, { mode: 0o755 })
}
const rootPkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const workspacePkg = JSON.parse(readFileSync(resolve(root, 'apps/workspace-service/package.json'), 'utf8'))

const herokuPkg = {
  name: 'stemproof-backend',
  private: true,
  type: 'module',
  packageManager: rootPkg.packageManager,
  engines: {
    node: rootPkg.engines.node,
  },
  scripts: {
    'heroku-postbuild':
      (process.env.EXNODE_LINUX ? 'chmod 755 bin/exnode && ' : '') +
      // Load the packaged routes before release without starting the server or touching storage.
      'node --import ./apps/workspace-service/src/workspace.ts --test apps/workspace-service/config.test.mjs apps/workspace-service/catalog-bundle.test.mjs apps/workspace-service/encoder-bundle.test.mjs',
  },
  dependencies: { ...workspacePkg.dependencies },
}

writeFileSync(resolve(output, 'package.json'), JSON.stringify(herokuPkg, null, 2) + '\n')
console.log(`Staged Heroku backend bundle at ${output}`)
