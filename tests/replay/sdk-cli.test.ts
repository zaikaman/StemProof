import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { beforeAll, expect, test } from 'vitest'
// @ts-expect-error untyped SDK module
import { parseArgs, runCli } from '../../sdk/cli.mjs'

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

function invoke(args: string[]) {
  const stdout: string[] = []
  const stderr: string[] = []
  const code = runCli(args, {
    out: (line: string) => stdout.push(line),
    err: (line: string) => stderr.push(line),
  })
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') }
}

const f = (rel: string) => join(fixtures, rel)

test('cli supports help, vectors, named flags, positional args, and exit codes', () => {
  const help = invoke(['--help'])
  expect(help.code).toBe(0)
  expect(help.stdout).toContain('Usage:')
  expect(help.stdout).toContain('Exit codes:')

  const vecPass = invoke(['--vector', 'grant'])
  expect(vecPass.code).toBe(0)
  expect(JSON.parse(vecPass.stdout)).toEqual({ overall: 'pass', reasons: ['PQ_MATCH'] })

  const vecFail = invoke(['--vector', 'wrong-brief'])
  expect(vecFail.code).toBe(1)
  expect(JSON.parse(vecFail.stdout).reasons).toEqual(['ZK_INPUT_MISMATCH'])

  const vecUnknown = invoke(['--vector', 'sealed'])
  expect(vecUnknown.code).toBe(2)
  expect(JSON.parse(vecUnknown.stdout).reasons).toEqual(['VIEW_KEY_MISSING'])

  const vecBad = invoke(['--vector', 'not-a-vector'])
  expect(vecBad.code).toBe(3)
  expect(vecBad.stderr).toContain('Unknown test vector')

  const pass = invoke([
    f('masters/a.wav'),
    '--brief', f('briefs/a.json'),
    '--policy', f('trust/policy.json'),
    '--validators', f('trust/validators.toml'),
    '--json',
  ])
  expect(pass.code).toBe(0)
  expect(JSON.parse(pass.stdout).overall).toBe('pass')

  const fail = invoke([
    f('masters/a.wav'),
    '--brief', f('briefs/b.json'),
    '--policy', f('trust/policy.json'),
    '--validators', f('trust/validators.toml'),
  ])
  expect(fail.code).toBe(1)
  const failReport = JSON.parse(fail.stdout)
  expect(failReport.overall).toBe('fail')
  expect(failReport.findings.some((item: { reason: string }) => item.reason === 'CAMPAIGN_MISMATCH')).toBe(true)

  const unknown = invoke([
    f('masters/stripped.wav'), f('briefs/a.json'), f('trust/policy.json'), f('trust/validators.toml'),
  ])
  expect(unknown.code).toBe(2)
  expect(JSON.parse(unknown.stdout).overall).toBe('unknown')

  const backup = invoke([
    f('masters/stripped.wav'),
    '--brief', f('briefs/a.json'),
    '--policy', f('trust/policy.json'),
    '--validators', f('trust/validators.toml'),
    '--backup', f('masters/a.stpf'),
  ])
  expect(backup.code).toBe(0)
  expect(JSON.parse(backup.stdout).overall).toBe('pass')
})

test('cli rejects invalid, missing, duplicate, unknown, and mixed arguments with exit 3', () => {
  expect(parseArgs(['--help'])).toEqual({ mode: 'help' })
  expect(parseArgs(['-h'])).toEqual({ mode: 'help' })
  expect(parseArgs(['--vector', 'treasury'])).toEqual({ mode: 'vector', name: 'treasury' })

  const badCases = [
    [],
    ['a.wav'],
    ['a.wav', '--brief', 'a.json', '--policy', 'p.json'],
    ['a.wav', '--brief'],
    ['a.wav', '--brief', '--policy', 'p.json', '--validators', 'v.toml'],
    ['--brief', 'a.json', '--policy', 'p.json', '--validators', 'v.toml'],
    ['a.wav', 'b.json', '--policy', 'p.json', '--validators', 'v.toml'],
    ['a.wav', 'a.json', 'p.json', 'v.toml', '--brief', 'b.json'],
    ['a.wav', '--brief', 'a.json', '--brief', 'b.json', '--policy', 'p.json', '--validators', 'v.toml'],
    ['a.wav', '--brief', 'a.json', '--policy', 'p.json', '--validators', 'v.toml', '--json', '--json'],
    ['a.wav', '--brief', 'a.json', '--policy', 'p.json', '--validators', 'v.toml', '--bogus'],
    ['a.wav', '-x'],
    ['--vector'],
    ['--vector', 'grant', '--brief', 'a.json'],
    ['--vector', 'grant', 'a.wav'],
    ['--help', '--json'],
  ]
  for (const args of badCases) {
    const res = invoke(args)
    expect(res.code).toBe(3)
    expect(res.stderr.length).toBeGreaterThan(0)
  }

  expect(invoke([f('does-not-exist.wav'), f('briefs/a.json'), f('trust/policy.json'), f('trust/validators.toml')]).code).toBe(3)
  expect(invoke([fixtures, f('briefs/a.json'), f('trust/policy.json'), f('trust/validators.toml')]).code).toBe(3)
})

test('cli runs standalone with relative ./index.js import', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'stemproof-cli-'))
  try {
    writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}')
    writeFileSync(join(cwd, 'index.js'), bundle)
    copyFileSync(join(root, 'sdk/cli.mjs'), join(cwd, 'cli.mjs'))
    const res = spawnSync(process.execPath, ['cli.mjs', '--vector', 'treasury'], { cwd, encoding: 'utf8' })
    expect(res.status).toBe(0)
    expect(JSON.parse(res.stdout)).toEqual({ overall: 'pass', reasons: ['ASSET_MATCH', 'MUXED_PAYEE_MATCH'] })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
