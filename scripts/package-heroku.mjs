import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const output = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'dist/heroku')

const requiredPaths = [
  'Procfile',
  '.env.example',
  'apps/workspace-service/certs',
  'apps/workspace-service/src',
  'apps/workspace-service/config.test.mjs',
  'apps/receipt-service/src/config.ts',
  'packages/stellar/src/identity.ts',
  'packages/ui/src/managedTrust.ts',
  'packages/ui/src/reviewKit.ts',
  'fixtures/trust/validators.toml',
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
    'heroku-postbuild': 'node --test apps/workspace-service/config.test.mjs',
  },
  dependencies: { ...workspacePkg.dependencies },
}

writeFileSync(resolve(output, 'package.json'), JSON.stringify(herokuPkg, null, 2) + '\n')
console.log(`Staged Heroku backend bundle at ${output}`)
