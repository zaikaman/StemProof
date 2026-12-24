import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { audit, securityDecision } from './quality-evidence.mjs'

function run(program, args, input) {
  return spawnSync(program, args, { input, encoding: 'utf8', windowsHide: true, maxBuffer: 128 << 20 })
}

export function advisory(ecosystem, invoke, exceptions) {
  for (let attempts = 1; attempts <= 3; attempts++) {
    const { status, stdout, stderr } = invoke()
    if (status === null) return { status: 'failed', attempts }
    try {
      const data = JSON.parse(stdout)
      if (!data.error) {
        const { findings } = audit(data, exceptions, ecosystem)
        if (status !== (findings.length ? 1 : 0)) throw Error()
        return { status: 'passed', attempts, findings }
      }
      if (data.advisories || data.vulnerabilities) return { status: 'failed', attempts }
    } catch {
      if (stdout.trim()) return { status: 'failed', attempts }
    }
    if (!status || !/\b(ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ERR_PNPM_FETCH_50[0234])\b|connection timed out|HTTP(?: status)?[ :]+50[0234]/i.test(stderr + stdout))
      return { status: 'failed', attempts }
  }
  return { status: 'unavailable', attempts: 3, reason: 'Transient advisory outage' }
}

export function secrets(mode, execute = run) {
  if (mode === 'full') {
    const shallow = execute('git', ['rev-parse','--is-shallow-repository'])
    if (shallow.status !== 0 || shallow.stdout.trim() !== 'false' ||
        execute('gitleaks',['git','--redact=100','--log-opts=--all','.']).status !== 0) return 'failed'
  }
  for (const source of [['--cached','HEAD'], []]) {
    const diff = execute('git',['diff','--no-ext-diff','--no-textconv','--unified=0',...source,'--'])
    if (diff.status !== 0 || execute('gitleaks',['stdin','--redact=100'],diff.stdout).status !== 0) return 'failed'
  }
  return 'passed'
}

export function resolved(f, locks) {
  if (f.ecosystem === 'cargo')
    return locks.cargo.includes('name = "' + f.module + '"\nversion = "' + f.version + '"')
  if (f.ecosystem !== 'pnpm') throw Error('Invalid ecosystem')
  return locks.pnpm.has(f.module + '@' + f.version)
}

export function scan(mode) {
  const read = path => readFileSync(path,'utf8')
  const locks = {
    cargo: read('Cargo.lock').replaceAll('\r',''),
    pnpm: new Set([...read('pnpm-lock.yaml').matchAll(/^  '?([^'\s]+@[^'\s(]+)'?:/gm)].map(m => m[1])),
  }
  const exceptions = JSON.parse(read('scripts/audit-exceptions.json'))
  const pnpm = advisory('pnpm', () => run('pwsh',['-NoProfile','-Command','pnpm audit --json; exit $LASTEXITCODE']), exceptions)
  const cargo = advisory('cargo', () => run('cargo-audit',['audit','--file','Cargo.lock','--json']), exceptions)
  const findings = [...(pnpm.findings ?? []), ...(cargo.findings ?? [])]
  if (findings.some(f => !resolved(f,locks))) throw Error('Audit does not match lockfile')
  const cache = 'target/security/open.json'
  const prior = existsSync(cache) ? JSON.parse(read(cache)) : []
  for (const f of [...JSON.parse(read('scripts/open-advisories.json')), ...prior]) {
    if (resolved(f,locks) && !findings.some(x => x.ecosystem === f.ecosystem && x.id === f.id &&
        x.module === f.module && x.version === f.version))
      findings.push({ ...f, review: null })
  }
  mkdirSync('target/security',{recursive:true})
  writeFileSync(cache,JSON.stringify(findings.map(({ecosystem,id,module,version}) => ({ecosystem,id,module,version}))))
  return { time: new Date().toISOString(), mode, secrets: secrets(mode), pnpm, cargo, findings }
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  const result = scan(process.argv.includes('--changes') ? 'changes' : 'full')
  const decision = securityDecision(result, process.argv.includes('--release'))
  console.log(JSON.stringify(result))
  if (decision.status === 'failed') process.exitCode = 1
}
