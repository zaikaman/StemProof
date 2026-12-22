import { isDeepStrictEqual } from 'node:util'

export function invariants(log) {
  const tests = [
    'test::atomic_checkout',
    'test_atomicity::exact_source_authorization_required_through_third_transfer',
    'test_atomicity::self_owned_checkout_requires_exact_external_sub_invocations_and_rolls_back_atomically',
    'test_atomicity::reused_id_cannot_replace_another_digest',
  ]
  const rows = []
  for (const contract of ['stemproof_checkout', 'stemproof_arrangement_checkout']) {
    const suite = log.split(/^[ \t]*Running /m).find(part => part.startsWith('unittests ') && part.split('\n')[0].includes(contract + '-'))
    for (const test of tests) {
      const result = suite?.split(/\r?\n/).find(line => line.startsWith('test ' + test + ' ... '))
      const status = !result ? 'unavailable' : result.endsWith(' ok') ? 'passed'
        : result.includes(' ... ignored') ? 'skipped' : 'failed'
      rows.push({ contract, test, status })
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

export function audit(data, exceptions) {
  if (!data.metadata?.vulnerabilities || !data.advisories) throw Error('Audit results unavailable')
  const findings = Object.values(data.advisories).flatMap(a => a.findings.map(({ version }) => {
    const id = a.github_advisory_id
    const review = exceptions.find(e => e.id === id && e.module === a.module_name && e.version === version &&
      e.reason?.trim() && Date.parse(e.expires) > Date.now())
    return { id, module: a.module_name, version, severity: a.severity, title: a.title, review: review ?? null }
  }))
  const count = Object.values(data.metadata.vulnerabilities).reduce((n, v) => n + v, 0)
  if (count && !findings.length) throw Error('Incomplete audit results')
  return { counts: data.metadata.vulnerabilities, findings, exceptions }
}
