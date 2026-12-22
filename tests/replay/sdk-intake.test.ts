import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { beforeAll, expect, test } from 'vitest'

const root = resolve('.')
const fixtures = resolve(root, 'fixtures')
let bundle = ''

beforeAll(async () => {
  const output = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'warn',
    build: {
      lib: { entry: resolve('sdk/index.js'), formats: ['es'] },
      write: false, minify: false, target: 'es2023',
    },
  })
  const outputs = Array.isArray(output) ? output : [output]
  const files = outputs.flatMap(item => ('output' in item ? item.output : []))
  const [entry] = files
  if (files.length !== 1 || entry?.type !== 'chunk') throw Error('SDK must be a single module')
  bundle = entry.code
})

function run(args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'stemproof-intake-'))
  try {
    copyFileSync(join(root, 'sdk/intake.mjs'), join(cwd, 'intake.mjs'))
    mkdirSync(join(cwd, 'node_modules/@stemproof/verify'), { recursive: true })
    writeFileSync(join(cwd, 'node_modules/@stemproof/verify/index.js'), bundle)
    writeFileSync(join(cwd, 'node_modules/@stemproof/verify/package.json'), JSON.stringify({
      name: '@stemproof/verify', version: '1.0.0', type: 'module',
      exports: { '.': './index.js' },
    }))
    return spawnSync(process.execPath, ['intake.mjs', ...args.map(path => join(fixtures, path))], {
      cwd, encoding: 'utf8',
    })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('intake reports pass, fail, unknown and usage errors with distinct exit codes', () => {
  const pass = run(['masters/a.wav', 'briefs/a.json', 'trust/policy.json', 'trust/validators.toml'])
  expect(pass.status).toBe(0)
  expect(JSON.parse(pass.stdout).overall).toBe('pass')

  const fail = run(['masters/a.wav', 'briefs/b.json', 'trust/policy.json', 'trust/validators.toml'])
  expect(fail.status).toBe(1)
  expect(JSON.parse(fail.stdout).overall).toBe('fail')

  const unknown = run(['masters/stripped.wav', 'briefs/a.json', 'trust/policy.json', 'trust/validators.toml'])
  expect(unknown.status).toBe(2)
  expect(JSON.parse(unknown.stdout).overall).toBe('unknown')

  const passWithBackup = run(['masters/stripped.wav', 'briefs/a.json', 'trust/policy.json',
    'trust/validators.toml', 'masters/a.stpf'])
  expect(passWithBackup.status).toBe(0)

  const missing = run(['masters/a.wav'])
  expect(missing.status).toBe(3)
  expect(missing.stderr).toContain('Expected WAV BRIEF POLICY VALIDATORS [BACKUP]')

  const missingFile = run(['does-not-exist.wav', 'briefs/a.json', 'trust/policy.json', 'trust/validators.toml'])
  expect(missingFile.status).toBe(3)
  expect(missingFile.stderr).toContain('ENOENT')
})
