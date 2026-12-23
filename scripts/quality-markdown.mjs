const cell = value => String(value).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
const table = (header, rows) => [
  header.join(' | '), header.map(() => '---').join(' | '),
  ...rows.map(row => row.map(cell).join(' | ')), '',
].join('\n')

export function markdown(report, contracts, cases, manifest) {
  const lines = [
    '# StemProof quality report', '',
    '**Required checks ' + report.status + '** · ' + report.started + ' to ' + report.finished, '',
    'Historical Stellar Testnet replay and local contract tests. No new transaction was submitted.', '',
    table(['Check', 'Status', 'Required', 'Measurement', 'Seconds'], report.checks.map(c =>
      [c.name, c.status, c.required ? 'yes' : 'no', c.summary, (c.ms / 1000).toFixed(2)])),
    '## Dependencies', '',
    'Unresolved findings block deployment. Advisory outages prevent release sign-off.', '',
  ]
  if (Array.isArray(report.audit?.findings)) {
    lines.push(report.audit.time + ' · ' + report.audit.mode + ' · secrets ' + report.audit.secrets,
      ...['pnpm','cargo'].map(k => k + ' ' + report.audit[k]?.status + ' ' + (report.audit[k]?.reason ?? '')), '')
    lines.push(table(['Advisory', 'Dependency', 'Severity', 'Review'], report.audit.findings.map(f =>
      [f.id, f.module + '@' + f.version, f.severity, f.review ? f.review.reason + ' until ' + f.review.expires : 'Open'])))
  }
  lines.push('## Settlement and rollback', '',
    'The checkout-costs.json artifact records local Soroban host estimates separately from network fees and browser timings.', '',
    table(['Contract', 'Test', 'Status'], contracts.map(c => [c.contract, c.test, c.status])),
    '## Adversarial verification', '',
    'Each engine must return the same complete report. The columns below show the overall verdict and the observed reasons for the expected check. See verification-matrix.json for all findings and input hashes.', '')
  const observed = (engine, expected) => {
    if (!engine) return 'unavailable'
    const reasons = engine.findings.filter(f => f.check === expected.check).map(f => f.reason)
    return engine.overall + ' / ' + ([...new Set(reasons)].join(', ') || 'missing')
  }
  lines.push(table(['Case', 'Status', 'Expected', 'CLI', 'WASM', 'SDK'], cases.map(c =>
    [c.name, c.status, c.expected ? [c.expected.check, c.expected.status, c.expected.reason].join(' / ') : 'unavailable',
      ...[c.cli, c.wasm, c.sdk].map(engine => observed(engine, c.expected))])))
  if (report.benchmark) {
    const b = report.benchmark
    lines.push('## Offline measurements', '',
      'Chromium ' + b.browser + ' on ' + b.cpu + ' with ' + b.ramGiB + ' GiB RAM. Times include file selection and waiting for the verdict. Memory sums renderer peak working sets, which may peak at different times.', '',
      table(['Operation', 'Milliseconds', 'Peak sum (MiB)'], [
        ['First WAV', b.first, b.regularPeak], ['Switch briefs', b.compare.join(', '), b.comparisonPeak],
        ['Two 96 MiB WAVs', b.maximum, b.maxPeak],
      ]))
  }
  lines.push('## Build artifacts', '', table(['File', 'Bytes', 'SHA-256'], manifest.artifacts.map(a =>
    [a.path, a.bytes, a.sha256])), 'See build-manifest.json for tool versions, contract-invariants.json for test identities, coverage/coverage-summary.json and coverage/rust-coverage-summary.json for file counts and report.json for command results.', '',
    'coverage/wasm-coverage-summary.json lists public WASM exports called and missed by offline Vitest tests. The combined suite must call 100% of public entry points. Native Rust line totals exclude crates/wasm/src.', '')
  return lines.join('\n')
}
