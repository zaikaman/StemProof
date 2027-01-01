#!/usr/bin/env node
// Standalone agency drop-folder intake gate demo using @stemproof/verify (zero Rust build).
// Stages 4 renamed copies of fixtures/orbit/masters/*.wav against a bumper-only stemproof/brief/2
// brief, plus EDITION_DURATION and MULTIPLE_BACKUPS_MATCH edge checks, prints a plain-language
// pass/block/hold summary table, and exits with the gate code (0 pass, 1 block, 2 hold, 3 error).
import { execSync, spawnSync } from 'node:child_process'
import { hash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dirname, '..')
const RELEASE_TAG = 'v1.2.7'
const RELEASE_BASE = `https://github.com/zaikaman/StemProof/releases/download/${RELEASE_TAG}`

function parseFlags(argv) {
  let tgz = process.env.STEMPROOF_VERIFY_TGZ || ''
  let offline = false
  let json = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--tgz') {
      const value = argv[++i]
      if (!value) throw Error('Missing path for --tgz')
      tgz = resolve(value)
    } else if (arg === '--offline') {
      offline = true
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/demo-intake.mjs [--tgz <verify.tgz>] [--offline] [--json]')
      process.exit(0)
    } else {
      throw Error(`Unknown argument: ${arg}`)
    }
  }
  return { tgz, offline, json }
}

async function stageVerifier(stageDir, flags) {
  let localTgz = flags.tgz
  if (!localTgz && existsSync(join(REPO_ROOT, 'dist/integrations/verify.tgz'))) {
    localTgz = join(REPO_ROOT, 'dist/integrations/verify.tgz')
  }
  const tgzPath = join(stageDir, 'verify.tgz')
  let sourceLabel
  if (localTgz) {
    if (!existsSync(localTgz)) throw Error(`Tarball not found: ${localTgz}`)
    const sumsPath = join(resolve(localTgz, '..'), 'SHA256SUMS')
    if (existsSync(sumsPath)) {
      const expected = readFileSync(sumsPath, 'utf8')
        .split(/\r?\n/)
        .map((line) => /^([0-9a-f]{64})  verify\.tgz$/.exec(line)?.[1])
        .find(Boolean)
      if (expected) {
        const actual = hash('sha256', readFileSync(localTgz))
        if (actual !== expected) throw Error(`SHA-256 mismatch for ${localTgz}`)
      }
    }
    copyFileSync(localTgz, tgzPath)
    sourceLabel = localTgz
  } else {
    if (flags.offline) throw Error('Offline mode requires --tgz or built dist/integrations/verify.tgz')
    const [tgzRes, sumsRes] = await Promise.all([
      fetch(`${RELEASE_BASE}/verify.tgz`, { signal: AbortSignal.timeout(30_000) }),
      fetch(`${RELEASE_BASE}/SHA256SUMS`, { signal: AbortSignal.timeout(30_000) }),
    ])
    if (!tgzRes.ok) throw Error(`Failed to download verify.tgz: HTTP ${tgzRes.status}`)
    if (!sumsRes.ok) throw Error(`Failed to download SHA256SUMS: HTTP ${sumsRes.status}`)
    const tgzBytes = Buffer.from(await tgzRes.arrayBuffer())
    const sumsText = await sumsRes.text()
    const expected = sumsText
      .split(/\r?\n/)
      .map((line) => /^([0-9a-f]{64})  verify\.tgz$/.exec(line)?.[1])
      .find(Boolean)
    if (!expected) throw Error('Missing verify.tgz entry in release SHA256SUMS')
    const actual = hash('sha256', tgzBytes)
    if (actual !== expected) throw Error(`SHA-256 mismatch downloading ${RELEASE_TAG}/verify.tgz`)
    writeFileSync(tgzPath, tgzBytes)
    sourceLabel = `${RELEASE_TAG} GitHub Release (SHA-256 verified)`
  }
  const consumerDir = join(stageDir, 'consumer')
  mkdirSync(consumerDir, { recursive: true })
  writeFileSync(join(consumerDir, 'package.json'), '{"private":true,"type":"module"}\n')
  copyFileSync(tgzPath, join(consumerDir, 'verify.tgz'))
  execSync('npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz', {
    cwd: consumerDir,
    stdio: 'pipe',
  })
  const cliPath = join(consumerDir, 'node_modules/@stemproof/verify/cli.mjs')
  const help = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' })
  return {
    cliPath,
    sourceLabel,
    supportsEvidenceDir: help.status === 0 && help.stdout.includes('--evidence-dir'),
  }
}

function extractStpfChunk(wavPath, outPath) {
  const wav = readFileSync(wavPath)
  let off = 12
  while (off + 8 <= wav.length) {
    const id = wav.toString('ascii', off, off + 4)
    const size = wav.readUInt32LE(off + 4)
    if (id === 'stpf') {
      writeFileSync(outPath, wav.subarray(off + 8, off + 8 + size))
      return
    }
    off += 8 + size + (size & 1)
  }
  throw Error(`No stpf chunk found in ${wavPath}`)
}

function runVerify(cliPath, args) {
  const res = spawnSync(process.execPath, [cliPath, ...args, '--json'], { encoding: 'utf8' })
  if (res.status === 3 || res.status === null) {
    throw Error(`stemproof-verify error (exit ${res.status}): ${res.stderr.trim()}`)
  }
  return { exitCode: res.status, report: JSON.parse(res.stdout) }
}

function actionLabel(exitCode) {
  if (exitCode === 0) return 'PASS'
  if (exitCode === 1) return 'BLOCK'
  return 'HOLD'
}

function summarizeReasons(report) {
  const primary = report.findings
    .filter((f) => f.status !== 'pass' && f.reason !== 'UNAVAILABLE')
    .map((f) => f.reason)
  const unique = [...new Set(primary)]
  if (unique.length === 0) return 'EDITION_APPROVED'
  const settled = report.findings.some((f) => f.check === 'settlement' && f.reason === 'TRANSFERS_MATCH' && f.status === 'pass')
  return settled ? `${unique.join(', ')} (TRANSFERS_MATCH)` : unique.join(', ')
}

function renderMarkdownTable(title, rows) {
  const lines = [
    `### ${title}`,
    '',
    '| File / check | Action | Exit | Payment | Key findings |',
    '| --- | --- | ---: | --- | --- |',
  ]
  for (const row of rows) {
    lines.push(`| \`${row.file}\` | **${row.action}** | ${row.exitCode} | ${row.payment} | ${row.findings} |`)
  }
  return lines.join('\n')
}

async function main() {
  const flags = parseFlags(process.argv.slice(2))
  const stageDir = mkdtempSync(join(tmpdir(), 'stemproof-intake-demo-'))
  try {
    const verifier = await stageVerifier(stageDir, flags)
    const dropDir = join(stageDir, 'delivery')
    const backupsDir = join(stageDir, 'backups')
    mkdirSync(dropDir, { recursive: true })
    mkdirSync(backupsDir, { recursive: true })

    const fixtures = [
      ['master-15s.wav', 'fixtures/orbit/masters/a.wav'],
      ['bumper-6s.wav', 'fixtures/orbit/masters/recut.wav'],
      ['wrong-campaign.wav', 'fixtures/orbit/masters/b.wav'],
      ['stripped-no-backup.wav', 'fixtures/orbit/masters/stripped.wav'],
    ]
    for (const [name, rel] of fixtures) {
      copyFileSync(join(REPO_ROOT, rel), join(dropDir, name))
    }

    const bumperBrief = join(REPO_ROOT, 'docs/demo/artifacts/bumper-only-brief.json')
    const policy = join(REPO_ROOT, 'fixtures/orbit/trust/policy.json')
    const validators = join(REPO_ROOT, 'fixtures/trust/validators.toml')

    const dropRows = []
    for (const [name] of fixtures) {
      const { exitCode, report } = runVerify(verifier.cliPath, [
        join(dropDir, name),
        '--brief', bumperBrief,
        '--policy', policy,
        '--validators', validators,
      ])
      const paymentFinding = report.findings.find((f) => f.reason === 'TRANSFERS_MATCH')
      dropRows.push({
        file: name,
        action: actionLabel(exitCode),
        exitCode,
        payment: paymentFinding?.status === 'pass' ? 'Valid' : 'Unknown',
        findings: summarizeReasons(report),
      })
    }

    const durationBrief = JSON.parse(readFileSync(join(REPO_ROOT, 'docs/demo/artifacts/delivery-brief.json'), 'utf8'))
    durationBrief.editions = [
      {
        ...durationBrief.editions[0],
        label: '15s master (wrong duration requested)',
        frames: 288000,
      },
    ]
    const durationBriefPath = join(stageDir, 'duration-mismatch-brief.json')
    writeFileSync(durationBriefPath, JSON.stringify(durationBrief, null, 2))
    const durationCheck = runVerify(verifier.cliPath, [
      join(dropDir, 'master-15s.wav'),
      '--brief', durationBriefPath,
      '--policy', policy,
      '--validators', validators,
    ])
    const edgeRows = [
      {
        file: 'master-15s.wav (wrong frames in brief/2)',
        action: actionLabel(durationCheck.exitCode),
        exitCode: durationCheck.exitCode,
        payment: durationCheck.report.findings.some((f) => f.reason === 'TRANSFERS_MATCH' && f.status === 'pass') ? 'Valid' : 'Unknown',
        findings: summarizeReasons(durationCheck.report),
      },
    ]

    if (verifier.supportsEvidenceDir) {
      copyFileSync(join(REPO_ROOT, 'fixtures/orbit/masters/a.stpf'), join(backupsDir, 'spring.stpf'))
      extractStpfChunk(join(REPO_ROOT, 'fixtures/orbit/masters/b.wav'), join(backupsDir, 'winter.stpf'))
      const ambigCheck = runVerify(verifier.cliPath, [
        join(dropDir, 'stripped-no-backup.wav'),
        '--evidence-dir', backupsDir,
        '--brief', join(REPO_ROOT, 'fixtures/orbit/briefs/a.json'),
        '--policy', policy,
        '--validators', validators,
      ])
      edgeRows.push({
        file: 'stripped-no-backup.wav (--evidence-dir spring+winter)',
        action: actionLabel(ambigCheck.exitCode),
        exitCode: ambigCheck.exitCode,
        payment: 'Unknown',
        findings: summarizeReasons(ambigCheck.report),
      })
    } else {
      edgeRows.push({
        file: 'stripped-no-backup.wav (--evidence-dir spring+winter)',
        action: 'SKIP',
        exitCode: '-',
        payment: '-',
        findings: `Requires --evidence-dir from @stemproof/verify on main (installed tarball ${RELEASE_TAG} predates it)`,
      })
    }

    const gateExit = dropRows.some((r) => r.exitCode === 1)
      ? 1
      : dropRows.some((r) => r.exitCode === 2)
        ? 2
        : 0

    if (flags.json) {
      console.log(JSON.stringify({
        verifier: verifier.sourceLabel,
        brief: 'docs/demo/artifacts/bumper-only-brief.json',
        dropFolder: dropRows,
        edgeChecks: edgeRows,
        gateExitCode: gateExit,
      }, null, 2))
    } else {
      console.log(`Verifier: ${verifier.sourceLabel}`)
      console.log('Brief: docs/demo/artifacts/bumper-only-brief.json (stemproof/brief/2, Northstar Spring, 6s bumper only)')
      console.log('')
      console.log(renderMarkdownTable('Simulated 4-file agency delivery', dropRows))
      console.log('')
      console.log(renderMarkdownTable('Additional stemproof/brief/2 and backup-ambiguity checks', edgeRows))
      console.log('')
      console.log(`Intake gate exit code: ${gateExit} (1 = blocked; expected for this mixed demo folder because 2 files fail and 1 is held)`)
    }
    process.exitCode = gateExit
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 3
})
