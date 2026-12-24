import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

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
  const run = promisify(execFile)
  const api = async path => JSON.parse((await run('gh', ['api', 'repos/' + repo + '/' + path])).stdout)
  const [latest, main] = await Promise.all([
    api('actions/workflows/verify.yml/runs?branch=main&head_sha=' + sha + '&per_page=1'),
    api('commits/main'),
  ])
  console.log(verifiedRun(sha, main.sha, latest.workflow_runs[0], repo, trigger))
}
