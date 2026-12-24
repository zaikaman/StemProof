[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/.."
$manifest = Get-Content dist/quality/build-manifest.json -Raw | ConvertFrom-Json
if ($manifest.status -ne 'passed' -or $manifest.source.dirty -ne $false -or
    (git branch --show-current) -cne 'main' -or
    $manifest.source.commit -cne (git rev-parse HEAD) -or (git status --porcelain)) {
    throw 'Start with a clean, verified build of main'
}
$other = if ((git config --get --default false core.autocrlf) -eq 'true') { 'false' } else { 'true' }
$base = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$name = "stemproof-" + [guid]::NewGuid().ToString('N')
$clone = Join-Path $base $name
# Hosted Windows runners can put the checkout and temporary directory on different volumes.
git clone --local --no-hardlinks --single-branch --branch main --config "core.autocrlf=$other" . $clone
Push-Location $clone
try {
    if ((git rev-parse HEAD) -cne $manifest.source.commit -or (git status --porcelain) -or
        (git config --get core.autocrlf) -cne $other) {
        throw 'Independent checkout differs from the tested commit'
    }
    pnpm install --frozen-lockfile --prefer-offline
    pnpm build
    if (git status --porcelain) { throw 'Build modified source files' }
} finally {
    Pop-Location
}
node --input-type=module -e @'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validArtifacts } from './scripts/candidate.mjs'
const { artifacts } = JSON.parse(readFileSync('dist/quality/build-manifest.json'))
if (!validArtifacts(artifacts, readFileSync)) throw Error('First build no longer matches its manifest')
for (const { path } of artifacts) {
  if (!readFileSync(path).equals(readFileSync(join(process.argv[1], path))))
    throw Error('Independent build differs at ' + path)
}
'@ $clone
if ((Resolve-Path -LiteralPath $clone).Path -cne (Join-Path $base $name) -or
    (Get-Item -LiteralPath $clone).LinkType) { throw 'Unexpected temporary checkout path' }
Remove-Item -LiteralPath $clone -Recurse -Force
