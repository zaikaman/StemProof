[CmdletBinding()]
param([switch]$Release)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
$env:CARGO_NET_OFFLINE = 'true'
Push-Location "$PSScriptRoot/../../.."
try {
    ./circuits/private-terms/build.ps1
    node "$PSScriptRoot/cli.mjs" fetch
    if ($Release) {
        node "$PSScriptRoot/cli.mjs" verify
    } else {
        node "$PSScriptRoot/cli.mjs" ci
        node "$PSScriptRoot/rehearse.mjs"
    }
    cargo clippy --locked -p stemproof-arrangement-checkout --features mpc --tests -- -D warnings
    # The Stellar CLI also writes the raw WASM into Cargo's release tree.
    # Isolate it so an MPC check cannot replace the historical demo artifact.
    $previousTarget = $env:CARGO_TARGET_DIR
    try {
        $env:CARGO_TARGET_DIR = "$PWD/target/mpc/build"
        stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features mpc --out-dir target/mpc
    } finally {
        $env:CARGO_TARGET_DIR = $previousTarget
    }
    Get-FileHash target/mpc/stemproof_arrangement_checkout.wasm
} finally {
    Pop-Location
}
