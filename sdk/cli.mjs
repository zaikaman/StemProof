#!/usr/bin/env node
import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { limits, verify, runVector } from './index.js'

const USAGE = [
  'Usage:',
  '  stemproof-verify <wav> --brief <brief.json> --policy <policy.json> --validators <validators.toml> [--backup <file.stpf>] [--json]',
  '  stemproof-verify <wav> <brief.json> <policy.json> <validators.toml> [backup.stpf]',
  '  stemproof-verify --vector <name>',
  '  stemproof-verify --help',
  '',
  'Vectors: grant, treasury, delegate, sealed, opened, wrong-key, compliance, wrong-brief',
  'Exit codes: 0 pass, 1 fail, 2 unknown, 3 input, flag, or runtime error.',
].join('\n')

const VALUE_FLAGS = new Set(['--brief', '--policy', '--validators', '--backup', '--vector'])
const VERIFY_FLAGS = ['--brief', '--policy', '--validators', '--backup']

function readBounded(path, limit) {
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw Error('Invalid input size')
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null)
      if (!n) throw Error('Truncated input')
      offset += n
    }
    if (fstatSync(fd).size !== stat.size) throw Error('Input changed')
    return bytes
  } finally {
    closeSync(fd)
  }
}

export function parseArgs(argv) {
  if (argv.length === 0) throw Error('Missing arguments. Run stemproof-verify --help for usage.')
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { mode: 'help' }

  const flags = new Map()
  const positional = []
  let json = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') {
      if (json) throw Error('Duplicate flag: --json')
      json = true
      continue
    }
    if (arg === '--help' || arg === '-h') {
      throw Error(`Unexpected arguments with ${arg}`)
    }
    if (VALUE_FLAGS.has(arg)) {
      if (flags.has(arg)) throw Error(`Duplicate flag: ${arg}`)
      const value = argv[++i]
      if (!value || value.startsWith('--')) throw Error(`Missing value for ${arg}`)
      flags.set(arg, value)
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      throw Error(`Unknown flag: ${arg}`)
    }
    positional.push(arg)
  }

  if (flags.has('--vector')) {
    if (positional.length > 0 || VERIFY_FLAGS.some((flag) => flags.has(flag))) {
      throw Error('--vector cannot be combined with verification files or flags')
    }
    return { mode: 'vector', name: flags.get('--vector') }
  }

  const hasVerifyFlag = VERIFY_FLAGS.some((flag) => flags.has(flag))
  if (hasVerifyFlag) {
    if (positional.length === 0) throw Error('Missing WAV file path')
    if (positional.length > 1) throw Error('Cannot mix positional arguments with named flags')
    for (const required of ['--brief', '--policy', '--validators']) {
      if (!flags.has(required)) throw Error(`Missing required flag: ${required}`)
    }
    return {
      mode: 'verify',
      wav: positional[0],
      brief: flags.get('--brief'),
      policy: flags.get('--policy'),
      validators: flags.get('--validators'),
      backup: flags.get('--backup'),
    }
  }

  if (positional.length !== 4 && positional.length !== 5) {
    throw Error('Expected WAV BRIEF POLICY VALIDATORS [BACKUP] or named flags')
  }
  return {
    mode: 'verify',
    wav: positional[0],
    brief: positional[1],
    policy: positional[2],
    validators: positional[3],
    backup: positional[4],
  }
}

export function runCli(argv, io = { out: console.log, err: console.error }) {
  try {
    const parsed = parseArgs(argv)
    if (parsed.mode === 'help') {
      io.out(USAGE)
      return 0
    }
    const report = parsed.mode === 'vector'
      ? runVector(parsed.name)
      : verify({
          wav: readBounded(parsed.wav, limits.wav),
          brief: readBounded(parsed.brief, limits.record),
          policy: readBounded(parsed.policy, limits.record),
          validators: readBounded(parsed.validators, limits.record),
          ...(parsed.backup !== undefined && { backup: readBounded(parsed.backup, limits.backup) }),
        })
    io.out(JSON.stringify(report))
    return report.overall === 'pass' ? 0 : report.overall === 'fail' ? 1 : 2
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error))
    return 3
  }
}

function isEntrypoint() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntrypoint()) {
  process.exitCode = runCli(process.argv.slice(2))
}
