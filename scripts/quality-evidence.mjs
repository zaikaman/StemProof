import { isDeepStrictEqual } from 'node:util'

// Soroban generates inline(always) XDR conversions at the attribute span.
// LLVM reports these as misses even when the XDR parity test calls them.
export function contractLines(lines, source, record) {
  const code = source.split(/\r?\n/)
  const declarations = new Set()
  for (const [, line] of record.matchAll(/^DA:(\d+),0\r?$/gm)) {
    if (code[Number(line) - 1]?.trim() === '#[contracttype]') declarations.add(Number(line))
  }
  const count = lines.count - declarations.size
  if (count < lines.covered) throw Error('Inconsistent contract coverage reports')
  return { count, covered: lines.covered, excludedDeclarations: [...declarations] }
}

export function invariants(log) {
  const tests = [
    'test::atomic_checkout',
    'test_generated::generated_settlement',
    'test_generated::settlement_boundaries',
    'test_atomicity::exact_source_authorization_required_through_third_transfer',
    'test_atomicity::self_owned_checkout_requires_exact_external_sub_invocations_and_rolls_back_atomically',
    'test_atomicity::reused_id_cannot_replace_another_digest',
  ]
  const rows = []
  const isCargo = log.split(/^[ \t]*Running /m).some(part => part.startsWith('unittests '))
  for (const contract of ['stemproof_checkout', 'stemproof_arrangement_checkout']) {
    const pkg = contract.replaceAll('_', '-')
    if (isCargo) {
      const suite = log.split(/^[ \t]*Running /m).find(part => part.startsWith('unittests ') && part.split('\n')[0].includes(contract + '-'))
      for (const test of tests) {
        const matches = suite?.split(/\r?\n/).filter(line => line.startsWith('test ' + test + ' ... '))
        const result = matches?.length === 1 ? matches[0] : undefined
        const status = !result ? 'unavailable' : result.endsWith(' ok') ? 'passed'
          : result.includes(' ... ignored') ? 'skipped' : 'failed'
        rows.push({ contract, test, status })
      }
    } else {
      const lines = log.split(/\r?\n/)
      for (const test of tests) {
        const escaped = test.replaceAll(':', '\\:')
        const re = new RegExp('^\\s*(PASS|FAIL|SKIP|TIMEOUT|LEAK)\\s+\\[\\s*[\\d.]+s\\](?:\\s+\\(\\s*\\d+\\/\\d+\\))?\\s+' + pkg + '(?:::[^\\s]+)?\\s+' + escaped + '\\s*$')
        const matches = lines.map(line => re.exec(line)?.[1]).filter(Boolean)
        const result = matches.length === 1 ? matches[0] : undefined
        const status = !result ? 'unavailable' : result === 'PASS' ? 'passed'
          : result === 'SKIP' ? 'skipped' : 'failed'
        rows.push({ contract, test, status })
      }
    }
  }
  return rows
}

export function matrix(assertions, cases) {
  return assertions.map(({ title, status }) => {
    const row = cases.find(c => c.name === title)
    if (!row) return { name: title, status: status === 'passed' ? 'unavailable' : status === 'failed' ? 'failed' : 'skipped' }
    const matches = status === 'passed' && row.status === 'passed' &&
      isDeepStrictEqual(row.cli, row.wasm) && isDeepStrictEqual(row.cli, row.sdk) &&
      row.cli.overall === row.expected.status &&
      row.cli.findings.some(f => isDeepStrictEqual(f, row.expected))
    return { ...row, status: matches ? 'passed' : 'failed' }
  })
}

export function requiredPassed(checks) {
  return checks.some(c => c.required) && checks.every(c => !c.required || c.status === 'passed')
}

function finding(ecosystem, id, name, version, severity, exceptions) {
  if (![id, name, version].every(x => typeof x === 'string' && x.trim())) throw Error('Invalid finding')
  const review = exceptions.find(e => e.ecosystem === ecosystem && e.id === id && e.module === name &&
    e.version === version && e.disposition === 'inapplicable' && e.scope?.trim() && e.evidence?.trim() &&
    e.reason?.trim() && Date.parse(e.expires) > Date.now())
  return { ecosystem, id, module: name, version, severity, review: review ?? null }
}

export function audit(data, exceptions, ecosystem = 'pnpm') {
  if (ecosystem === 'cargo') {
    const v = data.vulnerabilities
    if (!data.database?.['last-commit'] || !(data.lockfile?.['dependency-count'] > 0) ||
        !Array.isArray(v?.list) || v.count !== v.list.length || v.found !== (v.count > 0) ||
        data.settings?.ignore?.length !== 0) throw Error('Incomplete Rust audit')
    return { findings: v.list.map(({ advisory, package: pkg }) =>
      finding(ecosystem, advisory.id, pkg.name, pkg.version, advisory.cvss ?? 'unrated', exceptions)) }
  }
  const counts = data.metadata?.vulnerabilities
  if (!counts || !data.advisories || typeof data.advisories !== 'object' || Array.isArray(data.advisories) ||
      !['info','low','moderate','high','critical'].every(k =>
    Number.isSafeInteger(counts[k]) && counts[k] >= 0) || data.muted?.length) throw Error('Invalid pnpm audit')
  const findings = Object.values(data.advisories).flatMap(a => {
    if (!a.findings.length || !counts[a.severity]) throw Error('Incomplete audit')
    return a.findings.map(({ version }) =>
      finding(ecosystem, a.github_advisory_id, a.module_name, version, a.severity, exceptions))
  })
  for (const [level, count] of Object.entries(counts)) {
    if (count > findings.filter(f => f.severity === level).length) throw Error('Incomplete audit results')
  }
  return { counts, findings }
}

export function securityDecision(scan, release = false) {
  const failed = { status: 'failed', required: true, summary: 'Security evidence missing or blocking' }
  if (!scan || !Number.isFinite(Date.parse(scan.time)) || !['full','changes'].includes(scan.mode) ||
      scan.secrets !== 'passed' || !Array.isArray(scan.findings) ||
      scan.findings.some(f => !f.review ||
        !finding(f.ecosystem, f.id, f.module, f.version, f.severity, [f.review]).review)) return failed
  const results = ['pnpm','cargo'].map(key => scan[key])
  if (results.some(r => !r || ![1,2,3].includes(r.attempts) || !(r.status === 'passed' ||
    (r.status === 'unavailable' && r.attempts === 3 && r.reason === 'Transient advisory outage')))) return failed
  const outage = results.some(r => r.status === 'unavailable')
  for (const key of ['pnpm','cargo']) {
    const result = scan[key]
    if (result.status === 'passed' && !isDeepStrictEqual(result.findings,
      scan.findings.filter(f => f.ecosystem === key))) return failed
  }
  if (release && (outage || scan.mode !== 'full')) return failed
  return { status: outage ? 'unavailable' : 'passed', required: !outage,
    summary: outage ? 'Warning, transient advisory outage after three attempts' : 'Dependency and secret checks passed' }
}
