[CmdletBinding()]
param(
    [switch]$SkipBindings,
    [switch]$SkipContractBuild,
    [switch]$SkipSmartAccount
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$tools = if ($IsWindows) { Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin' } else { Join-Path $HOME '.local/share/stemproof-tools/bin' }
if ($tools -and (Test-Path -LiteralPath $tools)) { $env:PATH = "$tools$([IO.Path]::PathSeparator)$env:PATH" }
$oldTarget = $env:CARGO_TARGET_DIR
Push-Location "$PSScriptRoot/../../.."
try {
    if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
    # The compiled checkout tests sign browser orders via packages/stellar/src/permission.ts.
    if (!$SkipBindings) { ./scripts/build-bindings.ps1 }
    # The PLONK feature also enables tests against the public and private-offer WASMs.
    if (!$SkipContractBuild) { ./scripts/build-contract.ps1 -Check -SkipSmartAccount:$SkipSmartAccount }
    ./circuits/private-terms/build.ps1
    node circuits/private-terms/plonk/check.mjs
    $env:PLONK_WASM = "$PWD/target/v4/stemproof_arrangement_checkout.wasm"
    $env:PLONK_SAMPLE = "$PWD/target/private-terms/fresh.zkpf"
    $record = Get-Content fixtures/trust/v4-deployment.json -Raw | ConvertFrom-Json
    if ((Get-FileHash $env:PLONK_WASM).Hash -ne $record.wasmHash -or
        (Get-FileHash "$PSScriptRoot/vk.bin").Hash -ne $record.zkVkHash) { throw 'Testnet verifier drift' }
    cargo clippy --locked -p stemproof-arrangement-checkout --features plonk --tests -- -D warnings
    cargo test --locked --profile contract-tests -p stemproof-arrangement-checkout --features plonk --lib
    cargo test --locked --profile contract-tests -p stemproof-verification --lib --test plonk plonk
} finally {
    $env:CARGO_TARGET_DIR = $oldTarget
    Pop-Location
}
