[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$App,
    [Parameter(Mandatory)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$Archive,
    [Parameter(Mandatory)][ValidateSet('/health','/ready')][string]$HealthPath
)

$ErrorActionPreference = 'Stop'
if (!$env:HEROKU_API_KEY) { throw 'Missing HEROKU_API_KEY repository secret.' }
$headers = @{
    Authorization = "Bearer $env:HEROKU_API_KEY"
    Accept = 'application/vnd.heroku+json; version=3'
}
$api = "https://api.heroku.com/apps/$App"

function Get-AppResource([string]$Path) {
    Invoke-RestMethod -Uri "$api$Path" -Headers $headers -TimeoutSec 30
}

$appInfo = Get-AppResource ''
$origin = [uri]$appInfo.web_url
if ($origin.Scheme -ne 'https' -or $appInfo.name -cne $App) { throw 'Unexpected Heroku target.' }
$checksum = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
# Signed source URLs are temporary credentials. Do not log the source or build responses.
try {
    $source = Invoke-RestMethod "$api/sources" -Method Post -Headers $headers -TimeoutSec 30
    Invoke-WebRequest $source.source_blob.put_url -Method Put -InFile $Archive -ContentType '' -TimeoutSec 120 | Out-Null
    $payload = @{ source_blob = @{
        url = $source.source_blob.get_url
        checksum = "SHA256:$checksum"
        version = $env:HEAD_SHA
    } } | ConvertTo-Json -Compress
    $build = Invoke-RestMethod "$api/builds" -Method Post -Headers $headers -ContentType application/json -Body $payload -TimeoutSec 60
} catch {
    throw "Cannot submit source for $App. Check app access and Heroku activity."
}
Write-Host "Submitted build $($build.id) for $App at $env:HEAD_SHA"
while ($build.status -eq 'pending') {
    Start-Sleep -Seconds 2
    $build = Get-AppResource "/builds/$($build.id)"
}
if ($build.status -ne 'succeeded' -or !$build.release.id) {
    throw "Build $($build.id) failed for $App. Check Heroku activity."
}

# A healthy old dyno must not satisfy the rollout check.
$health = [uri]::new($origin, $HealthPath)
$expected = if ($HealthPath -eq '/health') { 204 } else { 200 }
for ($attempt = 0; $attempt -lt 90; $attempt++) {
    $dynos = Get-AppResource '/dynos'
    if ($dynos | Where-Object { $_.type -eq 'web' -and $_.release.id -eq $build.release.id -and $_.state -eq 'up' }) {
        try {
            $result = Invoke-WebRequest $health -MaximumRedirection 0 -TimeoutSec 10 -SkipHttpErrorCheck
            if ($result.StatusCode -eq $expected) {
                Write-Host "$App release $($build.release.id) passed $HealthPath"
                return
            }
        } catch {
            Write-Host "Waiting for $App to accept requests."
        }
    }
    Start-Sleep -Seconds 1
}
throw "New web release for $App did not pass $HealthPath."
