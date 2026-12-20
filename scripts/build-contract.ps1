[CmdletBinding()]
param([switch]$Check)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
$wasm = 'target/wasm32v1-none/release/stemproof_checkout.wasm'
stellar contract build --locked --optimize --manifest-path contracts/checkout/Cargo.toml
$spec = stellar contract info interface --wasm $wasm --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
$expected = Get-Content contracts/checkout/abi.json -Raw | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($spec -cne $expected) { throw 'Checkout v2 ABI drift' }
$arrangement = 'target/wasm32v1-none/release/stemproof_arrangement_checkout.wasm'
stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml
$interface = stellar contract info interface --wasm $arrangement --output json | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
if ($interface -cne $expected) { throw 'Arrangement checkout no longer matches the shared bindings' }
$pin = node --input-type=module -e "import { ARRANGEMENT } from './packages/stellar/src/deployment.ts'; console.log(ARRANGEMENT.deploymentWasmHash)"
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
pnpm --filter @stemproof/stellar typecheck
Get-FileHash $wasm | Format-List
