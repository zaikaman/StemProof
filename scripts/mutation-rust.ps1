[CmdletBinding()]
param(
    [string[]]$Package = @(),
    [string[]]$File = @(),
    [string]$Shard = '',
    [ValidateSet('', 'slice', 'round-robin')]
    [string]$Sharding = '',
    [switch]$InPlace,
    [switch]$CopyTarget,
    [switch]$ListOnly,
    [string]$Profile = '',
    [ValidateSet('cargo', 'nextest')]
    [string]$TestTool = 'cargo',
    [ValidateRange(1, 16)]
    [int]$Jobs = 1,
    [string]$Output = 'dist/quality/mutation',
    [ValidateRange(0, 100)]
    [double]$MinScore = 0
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Set-Location "$PSScriptRoot/.."

function Stop-Setup($reason) {
    [Console]::Error.WriteLine("Prerequisite or isolation error: $reason")
    exit 2
}

$forbidden = '^(STELLAR_|SOROBAN_|STEMPROOF_|EXNODE_)|(^|_)(RPC_URL|PRIVATE_KEY|SECRET_KEY|WALLET_SEED|WALLET_SECRET|LIVE_KEY|TESTNET_KEY|SECRET_SEED|SKIP_VERIFICATION|BYPASS_VERIFICATION|SKIP_VERIFY|BYPASS_VERIFY|DISABLE_VERIFICATION)$'
if (Get-ChildItem Env: | Where-Object Name -Match $forbidden) {
    Stop-Setup 'Remove live configuration, keys and verification overrides from the test environment'
}

$tools = if ($IsWindows) { Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin' } else { Join-Path $HOME '.local/share/stemproof-tools/bin' }
if ($tools -and (Test-Path -LiteralPath $tools)) { $env:PATH = "$tools$([IO.Path]::PathSeparator)$env:PATH" }
if (!(Get-Command cargo-mutants -ErrorAction SilentlyContinue)) {
    Stop-Setup 'Install cargo-mutants into %LOCALAPPDATA%\StemProof\tools\bin (Windows), ~/.local/share/stemproof-tools/bin (Linux), or PATH'
}

$env:CARGO_NET_OFFLINE = 'true'
$env:CI = 'true'

$hostTriple = ((rustc -vV | Select-String '^host:\s+').Line -replace '^host:\s+', '').Trim()
if (!$hostTriple) { Stop-Setup 'Unable to detect Rust host target triple' }
cargo metadata --locked --offline --format-version 1 --filter-platform $hostTriple | Out-Null
if ($LASTEXITCODE) { Stop-Setup 'Check Cargo.lock and run cargo fetch --locked online' }

$argsList = @('mutants', '--output', $Output)
if ($ListOnly) {
    $argsList += @('--list', '--json')
} else {
    $argsList += '--no-shuffle'
    if ($InPlace) {
        if ($Jobs -ne 1 -or $CopyTarget) { Stop-Setup 'In-place mutation needs one worker and its own target directory' }
        # cargo-mutants rejects even --jobs 1 alongside --in-place.
        $argsList += '--in-place'
    } else {
        $argsList += @('--jobs', "$Jobs")
        if ($CopyTarget) { $argsList += '--copy-target=true' }
    }
    if ($Profile) { $argsList += @('--profile', $Profile) }
    if ($TestTool -eq 'nextest') {
        if (!(Get-Command cargo-nextest -ErrorAction SilentlyContinue)) {
            Stop-Setup 'Install cargo-nextest into %LOCALAPPDATA%\StemProof\tools\bin (Windows), ~/.local/share/stemproof-tools/bin (Linux), or PATH'
        }
        $argsList += @('--test-tool', 'nextest')
    }
}
$packages = @($Package | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($packages.Count -gt 0) {
    foreach ($p in $packages) { $argsList += @('--package', $p) }
} else {
    $argsList += '--workspace'
}
foreach ($f in $File) { $argsList += @('--file', $f) }
if ($Shard) { $argsList += @('--shard', $Shard) }
if ($Sharding) { $argsList += @('--sharding', $Sharding) }
$private = $packages.Count -eq 1 -and $packages[0] -eq 'stemproof-arrangement-checkout'
if ($private) {
    $argsList += @('--features', 'v4')
    # `plonk` and `mpc` are mutually exclusive release features not compiled under `--features v4`.
    $argsList += @(
        '--exclude-re', '^contracts/arrangement/src/(plonk|mpc)\.rs:',
        '--exclude-re', '^contracts/arrangement/src/(\.\./)+circuits/private-terms/plonk/verifier\.rs:',
        '--exclude-re', '^contracts/arrangement/src/lib\.rs:(85|89|93|97):9: replace Checkout::(verify_plonk|activate_zk_vk|retire_zk_vk|active_zk_vk)\b'
    )
    # Historical compiled tests load prebuilt WASM. Fleet tests build each mutant.
    if (!$ListOnly) {
        $argsList += if ($TestTool -eq 'nextest') {
            @('--', '-E', 'not test(compiled)')
        } else {
            @('--', '--', '--skip', 'compiled')
        }
    }
}

New-Item -ItemType Directory -Force $Output | Out-Null

if ($ListOnly) {
    & cargo @argsList
    exit $LASTEXITCODE
}

& cargo @argsList
$mutExit = $LASTEXITCODE
# cargo-mutants exits: 0 = all caught, 2 = missed mutants, 3 = timeouts, 1/other = error/baseline failure
if ($mutExit -notin 0, 2, 3) {
    [Console]::Error.WriteLine("cargo-mutants failed with exit code $mutExit")
    exit 1
}

$outcomesPath = Join-Path $Output 'mutants.out/outcomes.json'
if (!(Test-Path -LiteralPath $outcomesPath)) {
    [Console]::Error.WriteLine("Missing mutation outcomes file: $outcomesPath")
    exit 1
}

$data = Get-Content -LiteralPath $outcomesPath -Raw | ConvertFrom-Json
$outcomes = @($data.outcomes | Where-Object { $_.scenario -ne 'Baseline' })
$caught = @($outcomes | Where-Object { $_.summary -eq 'CaughtMutant' }).Count
$missed = @($outcomes | Where-Object { $_.summary -eq 'MissedMutant' })
$timeout = @($outcomes | Where-Object { $_.summary -eq 'Timeout' }).Count
$unviable = @($outcomes | Where-Object { $_.summary -eq 'Unviable' }).Count
$total = $outcomes.Count
$tested = $caught + $missed.Count + $timeout
$score = if ($tested -gt 0) { [Math]::Round(($caught / $tested) * 100, 2) } else { 0 }
$scoreExcludingTimeout = if (($caught + $missed.Count) -gt 0) { [Math]::Round(($caught / ($caught + $missed.Count)) * 100, 2) } else { 0 }

$missedDetails = @($missed | ForEach-Object {
    $s = $_.scenario.Mutant
    [ordered]@{
        package = $s.package
        file = $s.file
        line = $s.span.start.line
        name = $s.name
        replacement = $s.replacement
    }
})

$summary = [ordered]@{
    finished = (Get-Date).ToUniversalTime().ToString('o')
    packages = if ($packages.Count -gt 0) { @($packages) } else { @('workspace') }
    shard = $Shard
    privateOffers = $private
    total = $total
    caught = $caught
    missed = $missed.Count
    timeout = $timeout
    unviable = $unviable
    tested = $tested
    scorePercent = $score
    scoreExcludingTimeoutPercent = $scoreExcludingTimeout
    minScorePercent = $MinScore
    exitCode = $mutExit
    missedMutants = $missedDetails
}

$summaryPath = Join-Path $Output 'summary.json'
$summary | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $summaryPath -Encoding utf8

Write-Host ("Rust mutation score: {0}% ({1}/{2} caught; {3} missed, {4} timeout, {5} unviable)" -f $score, $caught, $tested, $missed.Count, $timeout, $unviable)
if ($MinScore -gt 0 -and $score -lt $MinScore) {
    [Console]::Error.WriteLine("Mutation score $score% is below minimum floor $MinScore%")
    exit 1
}
exit 0
