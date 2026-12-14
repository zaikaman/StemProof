$ErrorActionPreference = 'Stop'
$runner = "$PSScriptRoot/../../scripts/test.ps1"
foreach ($name in 'STELLAR_SECRET_KEY','STEMPROOF_RPC_URL','STEMPROOF_SKIP_VERIFY') {
    $old = [Environment]::GetEnvironmentVariable($name)
    try {
        [Environment]::SetEnvironmentVariable($name, 'sentinel')
        foreach ($suite in 'signing','replay') {
            & pwsh -NoProfile -File $runner -Suite $suite 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 2) { throw "$suite failed to refuse $name" }
        }
    } finally { [Environment]::SetEnvironmentVariable($name, $old) }
}
