param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
$env:CARGO_NET_OFFLINE = 'true'
$env:MPC_REHEARSAL = (Resolve-Path -LiteralPath $Directory).Path
# Never replace the checkout's real approval or publish a rehearsal binary.
$stage = New-Item -ItemType Directory -Path "$Directory/source"
Copy-Item -LiteralPath Cargo.toml,Cargo.lock,contracts,crates,third-party -Recurse -Destination $stage
$assets = New-Item -ItemType Directory -Path "$stage/circuits/private-terms"
Copy-Item -LiteralPath "$Directory/approved.bin",circuits/private-terms/vk.bin -Destination $assets
$env:CARGO_TARGET_DIR = "$env:MPC_REHEARSAL/wasm-build"
stellar contract build --locked --optimize --manifest-path "$stage/contracts/arrangement/Cargo.toml" --features mpc --out-dir $Directory
Remove-Item Env:CARGO_TARGET_DIR
cargo test --locked -p stemproof-arrangement-checkout --features mpc test_zk
