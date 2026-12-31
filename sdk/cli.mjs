#!/usr/bin/env node
import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { hash } from 'node:crypto'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { limits, peekMasterDigest, verify, runVector } from './index.js'

const MAX_VAULT_FILES = 1000

const USAGE = [
  'Usage:',
  '  stemproof-verify <wav> --brief <brief.json> --policy <policy.json> --validators <validators.toml> [--backup <file.stpf> | --evidence-dir <dir>] [--json]',
  '  stemproof-verify <wav> <brief.json> <policy.json> <validators.toml> [backup.stpf]',
  '  stemproof-verify --vector <name>',
  '  stemproof-verify --help',
  '',
  'Vectors: grant, treasury, delegate, sealed, opened, wrong-key, compliance, wrong-brief',
  'Exit codes: 0 pass, 1 fail, 2 unknown, 3 input, flag, or runtime error.',
].join('\n')

const VALUE_FLAGS = new Set(['--brief', '--policy', '--validators', '--backup', '--evidence-dir', '--vector'])
const VERIFY_FLAGS = ['--brief', '--policy', '--validators', '--backup', '--evidence-dir']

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

function readPrefix(path, maxBytes) {
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return null
    const length = Math.min(stat.size, maxBytes)
    const bytes = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const n = readSync(fd, bytes, offset, length - offset, null)
      if (!n) break
      offset += n
    }
    return bytes.subarray(0, offset)
  } finally {
    closeSync(fd)
  }
}

function ambiguousReport(masterDigest, candidates) {
  const unavailable = (check) => ({
    check,
    target: check === 'recognition' ? 'editor' : 'package',
    status: 'unknown',
    reason: 'UNAVAILABLE',
    detail: 'unavailable',
    expected: null,
    actual: null,
  })
  return {
    schema: 'stemproof/review/1',
    overall: 'unknown',
    context: {
      campaignId: null,
      recipientId: null,
      useCode: null,
      useAt: null,
      policyId: null,
      policyHash: null,
      policyDate: null,
      editionDigest: null,
      masterDigest: masterDigest ?? null,
      orderDigest: null,
      txHash: null,
      networkId: null,
      ledger: null,
      purchasedAt: null,
      transfers: null,
      backupUsed: false,
    },
    findings: [
      {
        check: 'structure',
        target: 'package',
        status: 'unknown',
        reason: 'MULTIPLE_BACKUPS_MATCH',
        detail: 'Multiple .stpf backups match this stripped audio digest. Pass --backup explicitly to choose the campaign.',
        expected: '1 matching backup',
        actual: candidates,
      },
      unavailable('audio'),
      unavailable('recognition'),
      unavailable('signatures'),
      unavailable('scope'),
      unavailable('settlement'),
    ],
  }
}

function resolveEvidenceDir(dir, targetDigest) {
  const entries = readdirSync(dir)
  if (entries.length > MAX_VAULT_FILES) throw Error('Evidence directory exceeds file limit')
  const matches = []
  for (const name of entries) {
    const full = join(dir, name)
    const meta = lstatSync(full)
    if (!meta.isFile() || meta.isSymbolicLink()) continue
    if (extname(name).toLowerCase() !== '.stpf') continue
    const prefix = readPrefix(full, limits.record + 32)
    if (!prefix) continue
    try {
      if (peekMasterDigest(prefix) === targetDigest) matches.push({ name, path: full })
    } catch {
      continue
    }
  }
  matches.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const seen = new Set()
  const unique = []
  for (const candidate of matches) {
    const bytes = readBounded(candidate.path, limits.backup)
    const digest = hash('sha256', bytes)
    if (!seen.has(digest)) {
      seen.add(digest)
      unique.push({ name: candidate.name, bytes })
    }
  }
  if (unique.length === 0) return { kind: 'none' }
  if (unique.length === 1) return { kind: 'unique', ...unique[0] }
  return { kind: 'ambiguous', candidates: unique.map((item) => item.name) }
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
      evidenceDir: flags.get('--evidence-dir'),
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
    let report
    if (parsed.mode === 'vector') {
      report = runVector(parsed.name)
    } else {
      const inputs = {
        wav: readBounded(parsed.wav, limits.wav),
        brief: readBounded(parsed.brief, limits.record),
        policy: readBounded(parsed.policy, limits.record),
        validators: readBounded(parsed.validators, limits.record),
        ...(parsed.backup !== undefined && { backup: readBounded(parsed.backup, limits.backup) }),
      }
      report = verify(inputs)
      if (
        parsed.backup === undefined &&
        parsed.evidenceDir !== undefined &&
        report.context?.masterDigest &&
        report.findings.some((f) => f.reason === 'EVIDENCE_MISSING')
      ) {
        const lookup = resolveEvidenceDir(parsed.evidenceDir, report.context.masterDigest)
        if (lookup.kind === 'ambiguous') {
          report = ambiguousReport(report.context.masterDigest, lookup.candidates)
        } else if (lookup.kind === 'unique') {
          report = verify({ ...inputs, backup: lookup.bytes })
          const structure = report.findings.find((f) => f.check === 'structure' && f.status === 'pass')
          if (structure) {
            structure.detail = `Matched by audio digest from evidence dir (${lookup.name}). Identical stripped PCM cannot identify the original purchase.`
          }
        }
      }
    }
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
