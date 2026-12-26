[CmdletBinding()]
param([switch]$Check, [switch]$SkipTypecheck)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
$wasm = 'target/wasm32v1-none/release/stemproof_checkout.wasm'
stellar contract build --locked --optimize --manifest-path contracts/checkout/Cargo.toml
$spec = stellar contract info interface --wasm $wasm --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
$expected = Get-Content contracts/checkout/abi.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($spec -cne $expected) { throw 'Checkout v2 ABI drift' }
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features zk-compliance --out-dir target/zk-compliance
if ($LASTEXITCODE) { throw "Compliance contract build failed" }
$zkPin = node --input-type=module -e "import { complianceProfile } from './packages/stellar/src/deployment.ts'; console.log(complianceProfile.deploymentWasmHash)"
if ((Get-FileHash target/zk-compliance/stemproof_arrangement_checkout.wasm).Hash -ne $zkPin) { throw "Compliance checkout differs from Testnet deployment" }
# The confidential epoch has a separate token constructor and no plaintext asset allowlist.
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features confidential --out-dir target/confidential
$confPin = node --input-type=module -e "import { confidentialProfile } from './packages/stellar/src/deployment.ts'; console.log(confidentialProfile.deploymentWasmHash)"
if ((Get-FileHash target/confidential/stemproof_arrangement_checkout.wasm).Hash -ne $confPin) { throw 'Confidential checkout differs from Testnet deployment' }
# Candidate artifact. The prior four-argument PQ deployment keeps its own immutable pin.
# Build before the plain historical arrangement contract so target/wasm32v1-none/release keeps its 1-arg WASM.
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features v4-pq --out-dir target/v4-assets
$v4 = 'target/v4-assets/stemproof_arrangement_checkout.wasm'
if ((Get-FileHash $v4).Hash -ne 'b01ea4f9c650f3d72c2c12eb458e9cf80f2b1c80157262c4e8a49a1e1aebb70b') { throw 'Multi-asset v4 WASM drift' }
$v4Spec = stellar contract info interface --wasm $v4 --output json | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
$v4Expected = Get-Content contracts/arrangement/abi-v4.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 32 -Compress
if ($v4Spec -cne $v4Expected) { throw 'Multi-asset v4 ABI drift' }
stellar contract bindings typescript --wasm $v4 --output-dir target/v4-ts --overwrite
$v4Source = (Get-Content target/v4-ts/src/index.ts -Raw).Replace('constructor(public readonly options:', 'constructor(options:')
$v4Source = $v4Source -creplace '(?m)^  (ClientOptions as ContractClientOptions|MethodOptions|Result),','  type $1,'
$binding = 'packages/stellar/src/generated/checkout_v4.ts'
if ($Check) {
    if ((Get-Content $binding -Raw).TrimEnd().Replace("`r`n","`n") -cne $v4Source.TrimEnd().Replace("`r`n","`n")) { throw 'Saved v4 bindings differ' }
} else {
    Set-Content $binding $v4Source.TrimEnd()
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
# Node 24 strips types in the service and operator scripts. The base client already keeps options.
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
stellar contract build --locked --optimize --manifest-path contracts/smart-account/Cargo.toml --out-dir target/smart-account
$saWasm = 'target/smart-account/stemproof_smart_account.wasm'
if ((Get-FileHash $saWasm).Hash -ne '9b9857140d51a5dd6b8a9e890bbc7bd50747a07d25da26a0718c82e83854bc3f') { throw 'Smart account WASM drift' }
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
if (!$SkipTypecheck) {
    pnpm --filter @stemproof/stellar typecheck
}
Get-FileHash $wasm | Format-List
