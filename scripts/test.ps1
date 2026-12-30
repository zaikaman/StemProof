[CmdletBinding()]
param(
    [ValidateSet('all','cargo','vitest','signing','replay','service','browser','testnet')]
    [string]$Suite = 'all',
    [switch]$SkipBindings,
    [switch]$Coverage,
    [switch]$WasmCoverage,
    [string]$CoverageDir = 'coverage/unit',
    [switch]$SkipBuild,
    [string]$Shard = '',
    [ValidateSet('cargo', 'nextest')]
    [string]$TestTool = 'cargo',
    [switch]$ExcludeArrangement,
    [switch]$OnlyArrangement,
    [ValidateRange(1,16)]
    [int]$Workers = 3
)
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
    & pwsh -NoProfile -File scripts/test-testnet.ps1
    exit $LASTEXITCODE
}

$forbidden = '^(STELLAR_|SOROBAN_|STEMPROOF_(?!COVERAGE$|BROWSER_COVERAGE$|SHARDED_COVERAGE$)|EXNODE_)|(^|_)(RPC_URL|PRIVATE_KEY|SECRET_KEY|WALLET_SEED|WALLET_SECRET|LIVE_KEY|TESTNET_KEY|SECRET_SEED|SKIP_VERIFICATION|BYPASS_VERIFICATION|SKIP_VERIFY|BYPASS_VERIFY|DISABLE_VERIFICATION)$'
if (Get-ChildItem Env: | Where-Object Name -Match $forbidden) {
    Stop-Setup 'Remove live configuration, keys and verification overrides from the test environment'
}
# Cargo offline constrains dependency resolution. Check test sources separately
# because native test executables can still open sockets.
$testRoots = @('tests','contracts','crates','apps','packages')
function Get-TestSource([string]$directory) {
    foreach($item in Get-ChildItem -LiteralPath $directory -Force){
        if($item.Name -in 'node_modules','dist','target','test_snapshots','.vite'){continue}
        if($item.LinkType){Stop-Setup "Unexpected source link in $directory"}
        if($item.PSIsContainer){Get-TestSource $item.FullName}
        else {[IO.Path]::GetRelativePath($PWD.Path,$item.FullName).Replace('\','/')}
    }
}
$files = foreach ($directory in $testRoots) { Get-TestSource $directory }
if(!(Test-Path fixtures/masters/recut.wav -PathType Leaf)){Stop-Setup 'Missing pre-signed recut'}
foreach ($suitePath in 'tests/signing','tests/parity','tests/replay','tests/service','tests/e2e'){
    if(!($files -match "^$suitePath/.*\.(test|spec)\.tsx?$")){Stop-Setup "Empty suite $suitePath"}
}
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
        if (Select-String -LiteralPath $file -Pattern '^\s*(#\[ignore\b|(?:test|it|describe)(?:\.describe)?\.(skip|todo|fixme|skipIf|runIf)\b)' -Quiet) {
            Stop-Setup "Skipped deterministic case in $file"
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
    $hostTriple = ((rustc -vV | Select-String '^host:\s+').Line -replace '^host:\s+', '').Trim()
    if (!$hostTriple) { Stop-Setup 'Unable to detect Rust host target triple' }
    cargo metadata --locked --offline --format-version 1 --filter-platform $hostTriple | Out-Null
    if ($LASTEXITCODE) { Stop-Setup 'Check Cargo.lock and run cargo fetch --locked online' }
    Run-Check pwsh @('-NoProfile','-File','tests/setup/testnet.ps1')
    Run-Check pwsh @('-NoProfile','-File','tests/setup/runner.ps1')
    $tools = if ($IsWindows) { Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin' } else { Join-Path $HOME '.local/share/stemproof-tools/bin' }
    if ($tools -and (Test-Path -LiteralPath $tools)) { $env:PATH = "$tools$([IO.Path]::PathSeparator)$env:PATH" }
    if ($Coverage) {
        if (!(Get-Command cargo-llvm-cov -ErrorAction SilentlyContinue)) {
            Stop-Setup 'Install cargo-llvm-cov into %LOCALAPPDATA%\StemProof\tools\bin (Windows), ~/.local/share/stemproof-tools/bin (Linux), or PATH'
        }
        $covDir = 'dist/quality/coverage'
        New-Item -ItemType Directory -Force $covDir | Out-Null
        if ($ExcludeArrangement -and $OnlyArrangement) { Stop-Setup 'Specify at most one of -ExcludeArrangement or -OnlyArrangement' }
        if ($TestTool -eq 'nextest') {
            if (!(Get-Command cargo-nextest -ErrorAction SilentlyContinue)) {
                Stop-Setup 'Install cargo-nextest into %LOCALAPPDATA%\StemProof\tools\bin (Windows), ~/.local/share/stemproof-tools/bin (Linux), or PATH'
            }
            $covSw = [Diagnostics.Stopwatch]::StartNew()
            Run-Check cargo @('llvm-cov','clean','--profraw-only')
            Write-Host "[rust-cov] clean: $([Math]::Round($covSw.Elapsed.TotalSeconds, 1))s"
            if ($ExcludeArrangement) {
                $covSw.Restart()
                Run-Check cargo @('llvm-cov','nextest','--offline','--locked','--workspace','--exclude','stemproof-arrangement-checkout','--no-report','--status-level','pass','--final-status-level','none','--color','never')
                Write-Host "[rust-cov] nextest workspace (excl arrangement): $([Math]::Round($covSw.Elapsed.TotalSeconds, 1))s"
            } elseif ($OnlyArrangement) {
                $covSw.Restart()
                Run-Check cargo @('llvm-cov','nextest','--offline','--locked','-p','stemproof-arrangement-checkout','--lib','--no-report','--status-level','pass','--final-status-level','none','--color','never')
                Write-Host "[rust-cov] nextest arrangement: $([Math]::Round($covSw.Elapsed.TotalSeconds, 1))s"
            } else {
                # Run arrangement --lib separately so its #[cfg(not(any(test, feature = "v4")))] fallback is not compiled into an extra rlib.
                $covSw.Restart()
                Run-Check cargo @('llvm-cov','nextest','--offline','--locked','--workspace','--exclude','stemproof-arrangement-checkout','--no-report','--status-level','pass','--final-status-level','none','--color','never')
                Write-Host "[rust-cov] nextest workspace: $([Math]::Round($covSw.Elapsed.TotalSeconds, 1))s"
                $covSw.Restart()
                Run-Check cargo @('llvm-cov','nextest','--offline','--locked','-p','stemproof-arrangement-checkout','--lib','--no-report','--status-level','pass','--final-status-level','none','--color','never')
                Write-Host "[rust-cov] nextest arrangement: $([Math]::Round($covSw.Elapsed.TotalSeconds, 1))s"
            }
        } else {
            Run-Check cargo @('llvm-cov','--offline','--locked','--workspace','--no-report')
        }
        $nativeReport = @('llvm-cov','report','--ignore-filename-regex','crates[/\\]wasm[/\\]src[/\\]')
        Run-Check cargo ($nativeReport + @('--json','--summary-only','--output-path',"$covDir/rust-coverage.json"))
        Run-Check cargo ($nativeReport + @('--lcov','--output-path',"$covDir/rust.lcov"))
        Run-Check cargo ($nativeReport + @('--summary-only'))
    } else {
        Run-Check cargo @('test','--workspace','--locked','--offline')
    }
}
if ($Suite -eq 'cargo') { exit 0 }
if ((!(Test-Path node_modules/.bin/vitest) -and !(Test-Path node_modules/.bin/vitest.cmd)) -or !(Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Stop-Setup 'Install pnpm and run pnpm install --frozen-lockfile'
}
if ($Suite -in 'all','vitest','signing','service','replay') {
    if ($Coverage -or $WasmCoverage) {
        $wasmOutput = if ($Suite -in 'all','vitest') { 'dist/quality/coverage/wasm-coverage-summary.json' } else { "target/vitest-wasm-$Suite.json" }
        if (Test-Path -LiteralPath $wasmOutput) { Remove-Item -LiteralPath $wasmOutput }
    }
    if ($Suite -ne 'service' -and !$SkipBindings) { Run-Check pnpm @('bindings') }
    $options = @('exec','vitest','run',"--maxWorkers=$Workers")
    if ($Suite -notin 'all','vitest') { $options += @('--project',$Suite) }
    if ($Coverage) {
        $options += @('--coverage','--coverage.reporter=json','--coverage.reporter=json-summary',"--coverage.reportsDirectory=$CoverageDir")
    }
    $report="target/vitest-$Suite.json"
    New-Item -ItemType Directory -Force target | Out-Null
    try {
        if ($Coverage -or $WasmCoverage) {
            $raw = [IO.Directory]::CreateTempSubdirectory('stemproof-wasm-')
            $env:STEMPROOF_WASM_COVERAGE = $raw.FullName
        }
        Run-Check pnpm ($options + @('--reporter=default','--reporter=json',"--outputFile.json=$report"))
        $results=Get-Content $report -Raw | ConvertFrom-Json -AsHashtable
        if(!$results.numPassedTests -or $results.numPassedTests -ne $results.numTotalTests){throw 'Empty or skipped Vitest cases'}
        if ($Coverage -or $WasmCoverage) {
            $wasmArgs = @('scripts/wasm-coverage.mjs',$env:STEMPROOF_WASM_COVERAGE,$wasmOutput)
            if ($Suite -in 'signing','service','replay') { $wasmArgs += '--shard' }
            Run-Check node $wasmArgs
        }
    } finally {
        if ($raw) {
            Remove-Item Env:STEMPROOF_WASM_COVERAGE
            $raw.Delete($true)
        }
    }
}
if ($Suite -in 'all','browser') {
    node --input-type=module -e "import { chromium } from '@playwright/test'; const b = await chromium.launch(); await b.close()"
    if ($LASTEXITCODE) { Stop-Setup 'Run pnpm exec playwright install chromium' }
    if (!$SkipBuild) { Run-Check pnpm @('build') }
    if ($env:STEMPROOF_KEEP_REPLAY_CACHE -ne '1' -and (Test-Path -LiteralPath 'target/delivery-replay-cache')) {
        Remove-Item -LiteralPath 'target/delivery-replay-cache' -Recurse -Force
    }
    $env:PLAYWRIGHT_JSON_OUTPUT_NAME='target/playwright.json'
    $pwArgs = @('exec','playwright','test',"--workers=$Workers",'--reporter=dot,json')
    if ($Shard) { $pwArgs += "--shard=$Shard" }
    Run-Check pnpm $pwArgs
    $stats=(Get-Content target/playwright.json -Raw | ConvertFrom-Json -AsHashtable).stats
    if(!$stats.expected -or $stats.skipped -or $stats.flaky -or $stats.unexpected){throw 'Empty, skipped or unstable browser cases'}
}
