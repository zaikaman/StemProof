import { chmodSync, cpSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { hash } from 'node:crypto'
import { execFileSync, execSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build } from 'vite'

process.chdir(resolve(import.meta.dirname, '..'))
const out = resolve('dist/integrations')
mkdirSync(out, { recursive: true })
const stage = mkdtempSync(resolve('dist/sdk-'))
try {
  for (const name of ['package.json', 'index.d.ts', 'report.d.ts', 'README.md'])
    copyFileSync('sdk/' + name, stage + '/' + name)
  copyFileSync('LICENSE', stage + '/LICENSE')
  cpSync('third-party/notices', stage + '/notices', { recursive: true })
  copyFileSync('THIRD_PARTY_NOTICES.md', stage + '/notices/THIRD_PARTY_NOTICES.md')
  copyFileSync('fixtures/receipts/upstream/LICENSE', stage + '/notices/Apache-2.0.txt')
  const sysroot = execFileSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).trim()
  copyFileSync(sysroot + '/share/doc/rust/COPYRIGHT-library.html', stage + '/notices/rust-library.html')
  mkdirSync(stage + '/examples')
  for (const name of ['intake.mjs', 'browser.ts', 'receiver.mjs']) {
    copyFileSync('sdk/' + name, stage + '/examples/' + name)
    copyFileSync('sdk/' + name, out + '/' + name)
  }
  copyFileSync('sdk/cli.mjs', stage + '/cli.mjs')
  chmodSync(stage + '/cli.mjs', 0o755)
  copyFileSync('sdk/cli.mjs', out + '/cli.mjs')
  chmodSync(out + '/cli.mjs', 0o755)
  // Ship one offline module. Drop the unused wasm-bindgen URL loader so
  // consumers never need to resolve an extra file or configure asset paths.
  const [bundle] = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'warn',
    build: {
      lib: { entry: resolve('sdk/index.js'), formats: ['es'] },
      write: false, minify: false, target: 'es2023',
    },
  })
  const [entry] = bundle.output
  if (bundle.output.length !== 1 || entry.type !== 'chunk' || entry.code.includes('fetch('))
    throw Error('SDK must be a single offline module')
  writeFileSync(stage + '/index.js', entry.code)
  const [pack] = JSON.parse(execSync('npm pack --offline --ignore-scripts --json', { cwd: stage, encoding: 'utf8' }))
  const archive = readFileSync(stage + '/' + pack.filename)
  writeFileSync(out + '/verify.tgz', archive)
  const intake = readFileSync('sdk/intake.mjs')
  const cli = readFileSync('sdk/cli.mjs')
  // Keep verify.tgz on line 1 for callers reading the first SHA256SUMS entry.
  writeFileSync(
    out + '/SHA256SUMS',
    hash('sha256', archive) + '  verify.tgz\n' +
    hash('sha256', intake) + '  intake.mjs\n' +
    hash('sha256', cli) + '  cli.mjs\n',
  )
} finally {
  rmSync(stage, { recursive: true, force: true })
}
