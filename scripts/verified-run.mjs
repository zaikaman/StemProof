import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

export function verifiedRun(sha, main, run, repository, trigger) {
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== main || run?.head_sha !== sha ||
      run.head_branch !== 'main' || run.head_repository?.full_name !== repository ||
      run.conclusion !== 'success' || run.status !== 'completed' ||
      !Number.isSafeInteger(run.id) || (trigger && String(run.id) !== trigger))
    throw Error('Selected revision must be current main with successful verification')
  return run.id
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  const { GITHUB_REPOSITORY: repo, HEAD_SHA: sha, VERIFY_TRIGGER: trigger } = process.env
  const api = path => JSON.parse(execFileSync('gh',['api','repos/' + repo + '/' + path],{encoding:'utf8'}))
  const latest = api('actions/workflows/verify.yml/runs?branch=main&head_sha=' + sha + '&per_page=1')
  console.log(verifiedRun(sha,api('commits/main').sha,latest.workflow_runs[0],repo,trigger))
}
