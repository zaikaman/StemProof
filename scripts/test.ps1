[CmdletBinding()]
param([ValidateSet('all','cargo','signing','replay','service','browser','testnet')]
      [string]$Suite = 'all')
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."

function Stop-Setup($reason) {
    [Console]::Error.WriteLine("Prerequisite or isolation error: $reason")
    exit 2
}
function Run-Check($command, [string[]]$arguments) {
    & $command @arguments
    if ($LASTEXITCODE) { exit 1 }
}

if ($Suite -eq 'testnet') {
    if ($env:STEMPROOF_TEST_WALLET_APPROVED -cne 'yes' -or
        $env:STEMPROOF_PROFILE -cne 'testnet-p30-20261215' -or
        $env:STELLAR_RPC_URL -cne 'https://soroban-testnet.stellar.org' -or
        !$env:STEMPROOF_CHECKOUT) {
        Stop-Setup 'Explicit approval, configured checkout, profile and testnet RPC required'
    }
    if (!(Test-Path tests/live/testnet.ps1)) { Stop-Setup 'Live acceptance is not implemented yet' }
    & ./scripts/check-tools.ps1
    & ./scripts/assert-testnet.ps1 -NetworkProfile $env:STEMPROOF_PROFILE
    Run-Check pwsh @('-NoProfile','-File','tests/live/testnet.ps1')
    exit 0
}

$forbidden = '^(STELLAR_|SOROBAN_|STEMPROOF_|EXNODE_)|(^|_)(RPC_URL|PRIVATE_KEY|SECRET_KEY|WALLET_SEED|WALLET_SECRET|LIVE_KEY|TESTNET_KEY|SECRET_SEED|SKIP_VERIFICATION|BYPASS_VERIFICATION|SKIP_VERIFY|BYPASS_VERIFY|DISABLE_VERIFICATION)$'
if (Get-ChildItem Env: | Where-Object Name -Match $forbidden) {
    Stop-Setup 'Remove live configuration, keys and verification overrides from the test environment'
}
# Cargo offline constrains dependency resolution. Check test sources separately
# because native test executables can still open sockets.
$testRoots = @('tests','contracts','crates','apps','packages')
$files = git ls-files --cached --others --exclude-standard -- @testRoots
if ($LASTEXITCODE) { Stop-Setup 'Cannot enumerate deterministic test sources' }
foreach ($file in $files) {
    if ($file -match '^(contracts|crates)/.*(/(live|testnet)/|/(live|testnet)\w*\.rs$)') {
        Stop-Setup 'Keep live tests outside Cargo automatic discovery in tests/live'
    }
    if ($file -notmatch '\.(rs|[cm]?[jt]sx?)$' -or
        $file -match '(^|/)(live|testnet)/|\.(live|testnet)\.') { continue }
    if ($file -match '\.rs$' -or $file -match '(^|/)tests/|\.(test|spec)\.') {
        $blocked = '(STELLAR_SECRET|STEMPROOF_(LIVE|RPC|SKIP|BYPASS)|WALLET_SEED|WALLET_SECRET|LIVE_KEY|TESTNET_KEY|SECRET_SEED|SKIP_VERIFICATION|BYPASS_VERIFICATION|SKIP_VERIFY|BYPASS_VERIFY|DISABLE_VERIFICATION)'
        if ($file -match '\.rs$') { $blocked += '|\b(reqwest|ureq|TcpStream|UdpSocket|hyper)::|std::net::' }
        if (Select-String -LiteralPath $file -Pattern $blocked -Quiet) {
            Stop-Setup "Live input, network or bypass reference in $file"
        }
        if ($file -like 'tests/e2e/*.spec.ts' -and !(Select-String -LiteralPath $file -Pattern "from ['`"][./]+offline['`"]" -Quiet)) {
            Stop-Setup "Use the offline fixture in $file"
        }
    }
}
$env:CARGO_NET_OFFLINE = 'true'
$env:CI = 'true'
if ($Suite -in 'all','cargo') {
    if (!(Get-Command cargo -ErrorAction SilentlyContinue)) { Stop-Setup 'Install Rust via rustup' }
    cargo metadata --locked --offline --format-version 1 --filter-platform x86_64-pc-windows-msvc | Out-Null
    if ($LASTEXITCODE) { Stop-Setup 'Check Cargo.lock and run cargo fetch --locked online' }
    Run-Check pwsh @('-NoProfile','-File','tests/setup/testnet.ps1')
    Run-Check pwsh @('-NoProfile','-File','tests/setup/runner.ps1')
    Run-Check cargo @('test','--workspace','--locked','--offline')
}
if ($Suite -eq 'cargo') { exit 0 }
if (!(Test-Path node_modules/.bin/vitest.cmd) -or !(Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Stop-Setup 'Install pnpm and run pnpm install --frozen-lockfile'
}
if ($Suite -in 'all','signing','service','replay') {
    if ($Suite -ne 'signing' -and $Suite -ne 'service') { Run-Check pnpm @('bindings') }
    $options = @('exec','vitest','run')
    if ($Suite -ne 'all') { $options += @('--project',$Suite) }
    Run-Check pnpm $options
}
if ($Suite -in 'all','browser') {
    node --input-type=module -e "import { chromium } from '@playwright/test'; const b = await chromium.launch(); await b.close()"
    if ($LASTEXITCODE) { Stop-Setup 'Run pnpm exec playwright install chromium' }
    Run-Check pnpm @('build')
    Run-Check pnpm @('exec','playwright','test')
}
