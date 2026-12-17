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

# Every case below has at least one bad or absent prerequisite. A child process
# with a clean environment must exit before any RPC or account access.
$guard = Join-Path $PSScriptRoot '../../scripts/test-testnet.ps1'
$valid = @{
    STEMPROOF_TEST_WALLET_APPROVED = 'yes'
    STEMPROOF_PROFILE = 'testnet-p30-20261218-v2-1'
    STELLAR_RPC_URL = 'https://soroban-testnet.stellar.org'
    STEMPROOF_CHECKOUT = (Get-Content "$PSScriptRoot/../../fixtures/trust/deployment.json" -Raw | ConvertFrom-Json).checkout
    STEMPROOF_FRESH_KEYS = 'confirmed'
    STEMPROOF_PILOT_DIR = $PSScriptRoot
}
foreach ($invalid in @(
    @{ STEMPROOF_TEST_WALLET_APPROVED = 'no' },
    @{ STEMPROOF_FRESH_KEYS = 'no' },
    @{ STEMPROOF_PROFILE = 'public' },
    @{ STELLAR_RPC_URL = 'https://example.invalid' },
    @{ STEMPROOF_CHECKOUT = 'CINVALID' },
    @{ STEMPROOF_PILOT_DIR = '' }
    @{ STEMPROOF_TX_HASH = 'abcdef' }
)) {
    $child = [Diagnostics.ProcessStartInfo]::new('pwsh')
    $child.UseShellExecute = $false
    $child.RedirectStandardError = $true
    foreach ($argument in '-NoProfile','-File',$guard) { $child.ArgumentList.Add($argument) }
    $child.Environment.Remove('STEMPROOF_TX_HASH') | Out-Null
    foreach ($key in $valid.Keys) { $child.Environment[$key] = $valid[$key] }
    foreach ($key in $invalid.Keys) { $child.Environment[$key] = $invalid[$key] }
    $process = [Diagnostics.Process]::Start($child)
    $diagnostic = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 2 -or $diagnostic -notmatch 'Testnet prerequisites missing. Confirm fresh keys') {
        throw "Live runner failed to reject $($invalid.Keys)"
    }
}
