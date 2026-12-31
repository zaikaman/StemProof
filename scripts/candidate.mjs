import { securityDecision } from './quality-evidence.mjs'
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hash } from 'node:crypto'
import { scan } from './security.mjs'

export const artifactPaths = ['dist/stemproof.exe', 'generated/stemproof_bg.wasm', 'dist/verifier.html',
  'dist/studio-offline.html', 'dist/integrations/verify.tgz', 'target/wasm32v1-none/release/stemproof_checkout.wasm',
  'target/wasm32v1-none/release/stemproof_arrangement_checkout.wasm', 'target/private-offers/stemproof_arrangement_checkout.wasm',
  'target/v4/stemproof_arrangement_checkout.wasm',
  'pnpm-lock.yaml', 'Cargo.lock']

export function validArtifacts(artifacts, read) {
  return Array.isArray(artifacts) && artifacts.length === artifactPaths.length && artifactPaths.every(path => {
    const item = artifacts.find(a => a?.path === path)
    if (!Number.isSafeInteger(item?.bytes) || item.bytes <= 0 || !/^[a-f0-9]{64}$/.test(item.sha256)) return false
    if (!read) return true
    const bytes = read(path)
    return bytes.length === item.bytes && hash('sha256', bytes) === item.sha256
  })
}

const jobs = ['build-windows-cli','build-windows-wasm','build-windows-demo','build-windows','build-windows-verify','build-windows-contracts','reproduce-cli','reproduce-wasm-only','reproduce-sdk-web','reproduce-contracts','plonk-checks','fleet-rehearsal','security','build-verifiers','build-web','rust-lint','rust-checks','rust-checks-arrangement','judge-demo','vitest','playwright',
  'coverage-report','workspace','mutation-rust','mutation-rust-fast','mutation-ts-fast','mutation-ts','collector']

export const engineeringChecks = ['Contract invariants', 'Compiled arrangement contracts',
  'CLI, WASM and SDK parity', 'Independent rebuild']

export function engineeringSummary(result, checks, mutations) {
  return [
    '## Engineering evidence for [' + result.commit.slice(0, 12) + '](' + result.run + ')', '',
    ...engineeringChecks.map(name => '- **' + name + '** · ' + checks.find(c => c.name === name).summary),
    '- **Downloaded Windows build** · All nine artifacts and both lockfiles matched the build manifest.',
    '', mutations.trimEnd(), '', '',
  ].join('\n')
}

export function candidate(commit, results, report, rust, manifest, costs, readArtifact) {
  const outcomes = Object.fromEntries(jobs.map(name => [name,results[name]?.result ?? 'missing']))
  const identity = /^[a-f0-9]{40}$/.test(commit) && rust?.commit === commit && costs?.commit === commit &&
    [report,manifest].every(r => r?.source?.commit === commit && r.source.dirty === false)
  const artifactsMatch = typeof readArtifact === 'function' && validArtifacts(manifest?.artifacts, readArtifact)
  const verified = identity && artifactsMatch && report.status === 'passed' && manifest.status === 'passed' &&
    rust.status === 'passed' && costs.samples?.length === 6 &&
    [1,2,3,4,8,16].every(n => costs.samples.some(s => s?.licenses === n &&
      s.instructions > 0 && s.memoryBytes > 0 && s.payees?.length === n && s.writes > 0)) &&
    engineeringChecks.every(name =>
      report.checks?.some(check => check.name === name && check.required && check.status === 'passed')) &&
    Object.values(outcomes).every(result => result === 'success') && securityDecision(report.audit).status !== 'failed'
  return { commit, outcomes, identity, artifactsMatch, verified, releaseReady: verified && securityDecision(report.audit,true).status === 'passed' }
}

function checkRelease(directory) {
  if (!directory) throw Error('Provide the downloaded quality artifact directory')
  const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim()
  const commit = git('rev-parse','HEAD')
  if (git('branch','--show-current') !== 'main' || git('status','--porcelain'))
    throw Error('Rehearse a clean clone of main')
  const read = name => JSON.parse(readFileSync(resolve(directory,name + '.json'),'utf8'))
  const summary = read('candidate')
  const manifest = read('build-manifest')
  const results = Object.fromEntries(jobs.map(job => [job,{result:summary.outcomes?.[job]}]))
  const checked = candidate(commit,results,read('report'),read('rust-partial'),manifest,read('checkout-costs'),readFileSync)
  if (summary.commit !== commit || !summary.artifactsMatch || !summary.releaseReady || !checked.releaseReady)
    throw Error('Candidate evidence or artifact mismatch')
  const audit = scan('full')
  console.log(JSON.stringify({commit,run:summary.run,audit}))
  if (securityDecision(audit,true).status !== 'passed') throw Error('Release audit did not pass')
}

if (resolve(process.argv[1] ?? '') === import.meta.filename && process.argv[2] === '--release') {
  checkRelease(process.argv[3])
} else if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  const dir = 'dist/quality/'
  mkdirSync(dir,{recursive:true})
  const read = name => {
    try { return JSON.parse(readFileSync(dir + name + '.json','utf8')) } catch { return null }
  }
  const result = candidate(process.env.GITHUB_SHA, JSON.parse(process.env.JOB_RESULTS ?? '{}'),
    read('report'),read('rust-partial'),read('build-manifest'),read('checkout-costs'), path => {
      try { return readFileSync(resolve('target/distributed-build', path)) }
      catch (error) {
        if (error.code !== 'ENOENT') throw error
        console.error('Missing distributed file: ' + path)
        return Buffer.alloc(0)
      }
    })
  result.run = process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY + '/actions/runs/' +
    process.env.GITHUB_RUN_ID + '/attempts/' + process.env.GITHUB_RUN_ATTEMPT
  writeFileSync(dir + 'candidate.json',JSON.stringify(result,null,2)+'\n')
  if (result.verified) {
    const summary = engineeringSummary(result, read('report').checks, readFileSync(dir + 'mutation/summary.md', 'utf8'))
    writeFileSync(dir + 'report.md', summary + readFileSync(dir + 'report.md', 'utf8'))
  }
  appendFileSync(dir + 'report.md', [
    '', '## Candidate jobs', '', '[' + result.commit + '](' + result.run + ')', '',
    'Job | Result', '--- | ---',
    ...Object.entries(result.outcomes).map(([job,status]) => job + ' | ' + status),
    'Downloaded build checksums | ' + (result.artifactsMatch ? 'passed' : 'failed'),
    '', result.releaseReady ? 'CI evidence complete. Clean-clone rehearsal required.' : 'Release sign-off blocked.', '',
  ].join('\n'))
  console.log(JSON.stringify(result))
  if (!result.verified) process.exitCode = 1
}
