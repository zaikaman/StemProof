[CmdletBinding()]
param([switch]$AssembleOnly)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
$env:CARGO_NET_OFFLINE='true'

# Run bindings and contracts concurrently, then start SDK/web/fixtures as soon as bindings finish.
$logDir = New-Item -ItemType Directory -Force 'target/build-logs'
function Start-BuildTrack([string]$Name, [string]$Command) {
    $scriptPath = Join-Path $logDir "$Name.ps1"
    Set-Content -LiteralPath $scriptPath -Value "`$ErrorActionPreference = 'Stop'`n`$PSNativeCommandUseErrorActionPreference = `$true`n$Command" -Encoding utf8NoBOM
    $out = Join-Path $logDir "$Name.out.log"
    $err = Join-Path $logDir "$Name.err.log"
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process pwsh -ArgumentList @('-NoProfile', '-File', $scriptPath) -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
    return @{ Name = $Name; Process = $proc; Out = $out; Err = $err; Stopwatch = $sw }
}
function Wait-BuildTracks([hashtable[]]$Items) {
    $failed = @()
    foreach ($item in $Items) {
        $item.Process.WaitForExit()
        $item.Stopwatch.Stop()
        $elapsed = [Math]::Round($item.Stopwatch.Elapsed.TotalSeconds, 1)
        Write-Host "[$($item.Name)] finished in ${elapsed}s (exit $($item.Process.ExitCode))"
        if (Test-Path -LiteralPath $item.Out) {
            $text = Get-Content -LiteralPath $item.Out -Raw
            if ($text) { Write-Host "[$($item.Name)]`n$($text.TrimEnd())" }
        }
        if (Test-Path -LiteralPath $item.Err) {
            $etext = Get-Content -LiteralPath $item.Err -Raw
            if ($etext) { [Console]::Error.WriteLine("[$($item.Name) stderr]`n$($etext.TrimEnd())") }
        }
        if ($item.Process.ExitCode -ne 0) {
            $failed += "$($item.Name) (exit $($item.Process.ExitCode))"
        }
    }
    return $failed
}

$skipContracts = $env:STEMPROOF_SKIP_CONTRACTS -eq '1'
if ($AssembleOnly) {
    $assembleTracks = @(
        (Start-BuildTrack 'sdk' @'
node scripts/build-sdk.mjs
node scripts/fixtures/replay-arrangement.mjs
node scripts/check-sdk.mjs
'@),
        (Start-BuildTrack 'sums' 'node scripts/build-offline.ts --sums-only'),
        (Start-BuildTrack 'fixtures' './scripts/check-fixtures.ps1'),
        (Start-BuildTrack 'fixtures-index' 'node scripts/fixtures/index.mjs --check'),
        (Start-BuildTrack 'enrollment' './scripts/check-enrollment.ps1')
    )
    $failed = @(Wait-BuildTracks $assembleTracks)
    if ($failed.Count) {
        throw "Parallel build tracks failed: $($failed -join ', ')"
    }
} else {
    $bindingsCliTrack = Start-BuildTrack 'bindings-cli' './scripts/build-bindings.ps1 -OnlyCli'
    $bindingsWasmTrack = Start-BuildTrack 'bindings-wasm' @'
$env:CARGO_TARGET_DIR = 'target/wasm'
./scripts/build-bindings.ps1 -OnlyWasm -SkipProtocolLimits
'@
    $contractsTrack = $null
    if (!$skipContracts) {
        $contractsTrack = Start-BuildTrack 'contracts' @'
if ($env:STEMPROOF_SPLIT_CI -eq '1') {
    ./scripts/build-contract.ps1 -Check -SkipTypecheck -SkipSmartAccount
} else {
    ./scripts/build-contract.ps1 -Check -SkipTypecheck
}
$wasm = 'target/wasm32v1-none/release/stemproof_checkout.wasm'
$profile = node --input-type=module -e "import {TESTNET_IDENTITY} from './packages/stellar/src/identity.ts'; console.log(JSON.stringify(TESTNET_IDENTITY))" | ConvertFrom-Json
if ((Get-FileHash $wasm).Hash -ne $profile.deploymentWasmHash) { throw 'Deployment hash mismatch' }
'@
    }
    $failed = @(Wait-BuildTracks @($bindingsCliTrack, $bindingsWasmTrack))
    if ($failed.Count) {
        if ($contractsTrack) { $null = Wait-BuildTracks @($contractsTrack) }
        throw "Parallel build tracks failed: $($failed -join ', ')"
    }

    $phase2 = @(
        (Start-BuildTrack 'sdk' @'
node scripts/build-sdk.mjs
node scripts/fixtures/replay-arrangement.mjs
node scripts/check-sdk.mjs
'@),
        (Start-BuildTrack 'web' @'
pnpm -r run build
node scripts/build-offline.ts
'@),
        (Start-BuildTrack 'fixtures' './scripts/check-fixtures.ps1'),
        (Start-BuildTrack 'fixtures-index' 'node scripts/fixtures/index.mjs --check'),
        (Start-BuildTrack 'enrollment' './scripts/check-enrollment.ps1')
    )
    if ($contractsTrack) { $phase2 = @($contractsTrack) + $phase2 }
    $failed = @(Wait-BuildTracks $phase2)
    if ($failed.Count) {
        throw "Parallel build tracks failed: $($failed -join ', ')"
    }
    pnpm --filter @stemproof/stellar typecheck
}
$wasm='target/wasm32v1-none/release/stemproof_checkout.wasm'
# Preserve earlier evidence and unrelated local files in dist. Only replace the generated product.
$stage=(New-Item -ItemType Directory "dist/build-$([guid]::NewGuid())").FullName
foreach($dir in 'contract','offline','service','wasm'){New-Item -ItemType Directory "$stage/$dir"|Out-Null}
if ($skipContracts) {
    Copy-Item packages/stellar/src/generated/checkout.ts,contracts/checkout/abi.json "$stage/contract"
} else {
    Copy-Item $wasm,packages/stellar/src/generated/checkout.ts,contracts/checkout/abi.json "$stage/contract"
}
Copy-Item generated/stemproof* "$stage/wasm"
Copy-Item dist/stemproof.exe,dist/SHA256SUMS,dist/studio-offline.html,dist/verifier.html "$stage/offline"
Copy-Item apps/verifier/dist "$stage/studio" -Recurse
New-Item -ItemType Directory "$stage/studio/integrations" | Out-Null
foreach ($file in 'verify.tgz','SHA256SUMS','browser.ts','intake.mjs','cli.mjs','receiver.mjs') {
    Copy-Item "dist/integrations/$file" "$stage/studio/integrations"
}
$headers=Get-Content apps/studio/public/_headers -Raw
if ($env:VITE_RECEIPT_ORIGIN) {
    $url=[uri]$env:VITE_RECEIPT_ORIGIN
    if($url.Scheme -ne 'https' -or $url.GetLeftPart([UriPartial]::Authority) -cne $env:VITE_RECEIPT_ORIGIN -or $url.UserInfo){throw 'Expected an approved HTTPS collector origin'}
    $headers=$headers.Replace("connect-src 'self'","connect-src 'self' $env:VITE_RECEIPT_ORIGIN")
}
$headers|Set-Content "$stage/studio/_headers" -Encoding utf8NoBOM
Copy-Item "$stage/offline" "$stage/studio/downloads" -Recurse
$examples=Get-Content scripts/example-files.json -Raw | ConvertFrom-Json
$sortedExamples = @($examples | Sort-Object -CaseSensitive)
$sourceMap = node --input-type=module -e "import { readFileSync } from 'node:fs'; import { exampleSource } from './scripts/example-source.ts'; const list = JSON.parse(readFileSync('scripts/example-files.json', 'utf8')); console.log(JSON.stringify(Object.fromEntries(list.map(p => [p, exampleSource(p)]))))" | ConvertFrom-Json -AsHashtable
$checksums=foreach($path in $sortedExamples){
    if($path -cnotmatch '^(audio/[a-z0-9-]+\.wav|compliance/(spring|winter)\.(txt|stpf)|masters/([ab]|recut|stripped)\.wav|masters/a\.stpf|briefs/[ab]\.json|trust/(policy\.json|validators\.toml)|receipts/[ab]/proof\.json)$'){
        throw "Unreviewed example $path"
    }
    if ($path -notmatch '^[a-z0-9/.-]+$' -or $path.Contains('..') -or $path.StartsWith('/')) { throw 'Invalid example path' }
    $out="$stage/studio/examples/$path"
    [IO.Directory]::CreateDirectory((Split-Path $out))|Out-Null
    $source = $sourceMap[$path]
    Copy-Item -LiteralPath "fixtures/$source" -Destination $out
    $name=if($path -cmatch '^receipts/([ab])/proof.json$'){"proof-$($Matches[1]).json"}else{Split-Path $path -Leaf}
    "$((Get-FileHash -LiteralPath $out).Hash.ToLowerInvariant())  $name"
}
[IO.File]::WriteAllText("$stage/studio/downloads/EXAMPLE-SHA256SUMS", ($checksums -join "`n")+"`n")
$docker='apps/receipt-service/Dockerfile'
$files=@($docker,"$docker.dockerignore") + @(Get-Content "$docker.dockerignore"|Where-Object { $_.StartsWith('!') }|ForEach-Object {$_.Substring(1)})
foreach($path in $files){
    if($path -notmatch '^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$' -or $path.Contains('..')){throw 'Review Docker allowlist'}
    [IO.Directory]::CreateDirectory((Split-Path "$stage/service/$path"))|Out-Null
    Copy-Item -LiteralPath $path -Destination "$stage/service/$path"
}
./scripts/check-dist.ps1 -Directory $stage
$product=Join-Path $PWD 'dist/product'
if(Test-Path $product){
    if((Get-Item dist).LinkType -or (Get-Item $product).LinkType -or (Resolve-Path $product).Path -ne $product){throw 'Unexpected product path'}
    Remove-Item -LiteralPath $product -Recurse -Force
}
Rename-Item -LiteralPath $stage -NewName product
