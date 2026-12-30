[CmdletBinding()]
param(
    [switch]$Check,
    [switch]$SkipTypecheck,
    [switch]$SkipSmartAccount,
    [ValidatePattern('^github:[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+$')][string]$SourceRepo
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
$wasm = 'target/wasm32v1-none/release/stemproof_checkout.wasm'
stellar contract build --locked --optimize --manifest-path contracts/checkout/Cargo.toml
$spec = stellar contract info interface --wasm $wasm --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
$expected = Get-Content contracts/checkout/abi.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($spec -cne $expected) { throw 'Checkout v2 ABI drift' }
# Single frozen upgradeable v4 ABI (PQ hybrid, multi-asset, CAP-84 mux,
# smart-account payers, confidential mode 1, ZK compliance mode 2, and fleet upgrades).
# Historical v4 epoch WASMs remain verifiable at their deployment commits.
# Build before the plain historical arrangement contract so target/wasm32v1-none/release keeps its 1-arg WASM.
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features plonk --out-dir target/v4
$v4 = 'target/v4/stemproof_arrangement_checkout.wasm'
$v4Pin = node --input-type=module -e "import { V4_UNIFIED_WASM } from './packages/stellar/src/deployment.ts'; console.log(V4_UNIFIED_WASM)"
if ((Get-FileHash $v4).Hash -ne $v4Pin) { throw 'Unified v4 WASM drift' }
$v4Spec = stellar contract info interface --wasm $v4 --output json | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
$v4Expected = Get-Content contracts/arrangement/abi-v4.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
if ($v4Spec -cne $v4Expected) { throw 'Unified v4 ABI drift' }
stellar contract bindings typescript --wasm $v4 --output-dir target/v4-ts --overwrite
$v4Source = (Get-Content target/v4-ts/src/index.ts -Raw).Replace('constructor(public readonly options:', 'constructor(options:')
$v4Source = $v4Source -creplace '(?m)^  (ClientOptions as ContractClientOptions|MethodOptions|Result),','  type $1,'
$binding = 'packages/stellar/src/generated/checkout_v4.ts'
if ($Check) {
    if ((Get-Content $binding -Raw).TrimEnd().Replace("`r`n","`n") -cne $v4Source.TrimEnd().Replace("`r`n","`n")) { throw 'Saved v4 bindings differ' }
} else {
    Set-Content $binding $v4Source.TrimEnd()
}
$v4Verified = $null
if ($SourceRepo) {
    # SEP-55 Verified Build variant of the unified v4 contract; keeps the live
    # CBZMR5ON... pin (target/v4) untouched until a governed upgrade promotes it.
    stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features plonk --meta "source_repo=$SourceRepo" --out-dir target/v4-verified
    $v4Verified = 'target/v4-verified/stemproof_arrangement_checkout.wasm'
    $v4VerifiedSpec = stellar contract info interface --wasm $v4Verified --output json | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
    if ($v4VerifiedSpec -cne $v4Expected) { throw 'Verified v4 ABI drift' }
    $v4MetaJson = stellar contract info meta --wasm $v4Verified --output json
    $v4Meta = $v4MetaJson | ConvertFrom-Json
    $repoEntry = @($v4Meta | Where-Object { $_.sc_meta_v0.key -ceq 'source_repo' })
    if ($repoEntry.Count -ne 1 -or $repoEntry[0].sc_meta_v0.val -cne $SourceRepo) {
        throw "Verified v4 source_repo metadata mismatch: expected $SourceRepo"
    }
    node --input-type=module -e "import { readFileSync } from 'node:fs'; import assert from 'node:assert/strict'; const mod = new WebAssembly.Module(readFileSync(process.argv[1])); const sections = WebAssembly.Module.customSections(mod, 'contractmetav0'); assert.ok(sections.length > 0, 'Missing contractmetav0 section'); const text = sections.map(s => new TextDecoder().decode(new Uint8Array(s))).join('\n'); const m = text.match(/github:([a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+)/); assert.ok(m && 'github:' + m[1] === process.argv[2], 'Stellar Lab source_repo parse mismatch');" $v4Verified $SourceRepo
}
# The new deployment is kept separately from the historical replay artifact.
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features private-offers --out-dir target/private-offers
$candidate = 'target/private-offers/stemproof_arrangement_checkout.wasm'
$active = node --input-type=module -e "import { ARRANGEMENT } from './packages/stellar/src/deployment.ts'; console.log(JSON.stringify(ARRANGEMENT))" | ConvertFrom-Json
$record = Get-Content fixtures/trust/private-deployment.json -Raw | ConvertFrom-Json
if ($active.epoch -cne $record.profile -or $active.checkout -cne $record.checkout -or
    $active.nativeSac -cne $record.nativeSac -or $active.firstLedger -ne $record.ledger -or
    $active.deploymentWasmHash -cne $record.wasmHash -or (Get-FileHash $candidate).Hash -ne $record.wasmHash) {
    throw 'Private checkout deployment mismatch'
}
$privateSpec = stellar contract info interface --wasm $candidate --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($privateSpec -cne $expected) { throw 'Private checkout ABI drift' }
$arrangement = 'target/wasm32v1-none/release/stemproof_arrangement_checkout.wasm'
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml
$interface = stellar contract info interface --wasm $arrangement --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($interface -cne $expected) { throw 'Arrangement checkout no longer matches the shared bindings' }
$pin = node --input-type=module -e "import { HISTORICAL_ARRANGEMENT as ARRANGEMENT } from './packages/stellar/src/deployment.ts'; console.log(ARRANGEMENT.deploymentWasmHash)"
if ((Get-FileHash $arrangement).Hash -ne $pin) { throw 'Arrangement checkout differs from its Testnet deployment' }
node -e "const m=new WebAssembly.Module(require('fs').readFileSync(process.argv[1]));require('assert').deepStrictEqual(WebAssembly.Module.exports(m).filter(x=>x.kind==='function').map(x=>x.name).sort(),['__constructor','checkout','settled'])" $wasm
stellar contract bindings typescript --wasm $wasm --output-dir target/checkout-ts --overwrite
# CLI emits value imports for types. Preserve verbatimModuleSyntax.
$source = Get-Content target/checkout-ts/src/index.ts -Raw
# Node 22.18+ strips types in the service and operator scripts. The base client already keeps options.
$source = $source.Replace('constructor(public readonly options:', 'constructor(options:')
$source = $source -creplace '(?m)^  (ClientOptions as ContractClientOptions|MethodOptions|Result),','  type $1,'
if ($source -cnotmatch 'slot: u32;' -or $source -cnotmatch 'price: u64;' -or $source -cnotmatch 'valid_until: u64;' -or $source -cnotmatch 'items: Array<StandingItem>') { throw 'Binding drift' }
New-Item -ItemType Directory -Force packages/stellar/src/generated | Out-Null
if ($Check) {
    $saved=Get-Content packages/stellar/src/generated/checkout.ts -Raw
    if ($saved.TrimEnd().Replace("`r`n","`n") -cne $source.TrimEnd().Replace("`r`n","`n")) { throw 'Saved checkout bindings differ from the reviewed contract' }
} else {
    Set-Content packages/stellar/src/generated/checkout.ts $source.TrimEnd()
}
# CAP-0071 campaign passkey smart account contract (T070 / T071)
if (!$SkipSmartAccount) {
    stellar contract build --locked --optimize --manifest-path contracts/smart-account/Cargo.toml --out-dir target/smart-account
    $saWasm = 'target/smart-account/stemproof_smart_account.wasm'
    if ((Get-FileHash $saWasm).Hash -ne 'c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475') { throw 'Smart account WASM drift' }
    $saSpec = stellar contract info interface --wasm $saWasm --output json | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
    $saExpected = Get-Content contracts/smart-account/abi.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
    if ($saSpec -cne $saExpected) { throw 'Smart account ABI drift' }
    stellar contract bindings typescript --wasm $saWasm --output-dir target/smart-account-ts --overwrite
    $saSource = (Get-Content target/smart-account-ts/src/index.ts -Raw).Replace('constructor(public readonly options:', 'constructor(options:')
    $saSource = $saSource -creplace '(?m)^  (ClientOptions as ContractClientOptions|MethodOptions|Result),','  type $1,'
    $saBinding = 'packages/stellar/src/generated/smart_account.ts'
    if ($Check) {
        if ((Get-Content $saBinding -Raw).TrimEnd().Replace("`r`n","`n") -cne $saSource.TrimEnd().Replace("`r`n","`n")) { throw 'Saved smart account bindings differ' }
    } else {
        Set-Content $saBinding $saSource.TrimEnd()
    }
}
if (!$SkipTypecheck) {
    pnpm --filter @stemproof/stellar typecheck
}
Get-FileHash $wasm | Format-List
Get-FileHash $v4 | Format-List
if ($v4Verified) {
    Get-FileHash $v4Verified | Format-List
}
