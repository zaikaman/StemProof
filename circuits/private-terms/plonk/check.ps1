[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
$oldTarget = $env:CARGO_TARGET_DIR
Push-Location "$PSScriptRoot/../../.."
try {
    if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
    # The compiled checkout tests sign browser orders via packages/stellar/src/permission.ts.
    ./scripts/build-bindings.ps1
    # The PLONK feature also enables tests against the public and private-offer WASMs.
    ./scripts/build-contract.ps1 -Check
    ./circuits/private-terms/build.ps1
    node circuits/private-terms/plonk/check.mjs
    $env:CARGO_TARGET_DIR = "$PWD/target/plonk-build"
    stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features plonk --out-dir target/plonk
    $env:CARGO_TARGET_DIR = $oldTarget
    $env:PLONK_WASM = "$PWD/target/plonk/stemproof_arrangement_checkout.wasm"
    $env:PLONK_SAMPLE = "$PWD/target/private-terms/fresh.zkpf"
    $record = Get-Content fixtures/trust/v4-deployment.json -Raw | ConvertFrom-Json
    if ((Get-FileHash $env:PLONK_WASM).Hash -ne $record.wasmHash -or
        (Get-FileHash "$PSScriptRoot/vk.bin").Hash -ne $record.zkVkHash) { throw 'Testnet verifier drift' }
    cargo clippy --locked -p stemproof-arrangement-checkout --features plonk --tests -- -D warnings
    cargo test --locked -p stemproof-arrangement-checkout --features plonk --lib
    cargo test --locked -p stemproof-verification plonk
} finally {
    $env:CARGO_TARGET_DIR = $oldTarget
    Pop-Location
}
