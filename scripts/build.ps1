[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
$env:CARGO_NET_OFFLINE='true'
# The contract check type-checks @stemproof/stellar, including permission.ts.
./scripts/build-bindings.ps1

# Run independent contract, SDK, web/offline, and fixture tracks concurrently.
$logDir = New-Item -ItemType Directory -Force 'target/build-logs'
$tracks = @(
    @{
        Name = 'contracts'
        Command = @'
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
./scripts/build-contract.ps1 -Check
$wasm = 'target/wasm32v1-none/release/stemproof_checkout.wasm'
$profile = node --input-type=module -e "import {TESTNET_IDENTITY} from './packages/stellar/src/identity.ts'; console.log(JSON.stringify(TESTNET_IDENTITY))" | ConvertFrom-Json
if ((Get-FileHash $wasm).Hash -ne $profile.deploymentWasmHash) { throw 'Deployment hash mismatch' }
'@
    },
    @{
        Name = 'sdk'
        Command = @'
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
node scripts/build-sdk.mjs
node scripts/fixtures/replay-arrangement.mjs
node scripts/check-sdk.mjs
'@
    },
    @{
        Name = 'web'
        Command = @'
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
pnpm -r run build
node scripts/build-offline.ts
'@
    },
    @{
        Name = 'fixtures'
        Command = @'
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
./scripts/check-fixtures.ps1
node scripts/fixtures/index.mjs --check
./scripts/check-enrollment.ps1
'@
    }
)
$running = foreach ($track in $tracks) {
    $scriptPath = Join-Path $logDir "$($track.Name).ps1"
    Set-Content -LiteralPath $scriptPath -Value $track.Command -Encoding utf8NoBOM
    $out = Join-Path $logDir "$($track.Name).out.log"
    $err = Join-Path $logDir "$($track.Name).err.log"
    $proc = Start-Process pwsh -ArgumentList @('-NoProfile', '-File', $scriptPath) -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
    @{ Name = $track.Name; Process = $proc; Out = $out; Err = $err }
}
$failed = @()
foreach ($item in $running) {
    $item.Process.WaitForExit()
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
if ($failed.Count) {
    throw "Parallel build tracks failed: $($failed -join ', ')"
}
$wasm='target/wasm32v1-none/release/stemproof_checkout.wasm'
# Preserve earlier evidence and unrelated local files in dist. Only replace the generated product.
$stage=(New-Item -ItemType Directory "dist/build-$([guid]::NewGuid())").FullName
foreach($dir in 'contract','offline','service','wasm'){New-Item -ItemType Directory "$stage/$dir"|Out-Null}
Copy-Item $wasm,packages/stellar/src/generated/checkout.ts,contracts/checkout/abi.json "$stage/contract"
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
$checksums=foreach($path in ($examples | Sort-Object -CaseSensitive)){
    if($path -cnotmatch '^(audio/[a-z0-9-]+\.wav|compliance/(spring|winter)\.(txt|stpf)|masters/([ab]|recut|stripped)\.wav|masters/a\.stpf|briefs/[ab]\.json|trust/(policy\.json|validators\.toml)|receipts/[ab]/proof\.json)$'){
        throw "Unreviewed example $path"
    }
    if ($path -notmatch '^[a-z0-9/.-]+$' -or $path.Contains('..') -or $path.StartsWith('/')) { throw 'Invalid example path' }
    $out="$stage/studio/examples/$path"
    [IO.Directory]::CreateDirectory((Split-Path $out))|Out-Null
    $source = node --input-type=module -e "import { exampleSource } from './scripts/example-source.ts'; console.log(exampleSource(process.argv[1]))" $path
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
