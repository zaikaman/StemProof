# Both targets must use the exact same dependency graph and edition verifier.
[CmdletBinding()]
param(
    [switch]$OnlyCli,
    [switch]$OnlyWasm,
    [switch]$SkipProtocolLimits
)
$ErrorActionPreference = 'Stop'
if ($OnlyCli -and $OnlyWasm) { throw 'Specify at most one of -OnlyCli or -OnlyWasm' }
$buildCli = !$OnlyWasm
$buildWasm = !$OnlyCli
Push-Location "$PSScriptRoot/.."
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
try {
    if (!$SkipProtocolLimits) {
        node scripts/protocol-limits.mjs --check
        if ($LASTEXITCODE) { throw 'Regenerate protocol limits' }
    }
    $target = 'wasm32-unknown-unknown'
    if ($buildWasm) {
        $tool = Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin/wasm-bindgen.exe'
        if (!(Test-Path -LiteralPath $tool)) {
            $tool = (Get-Command wasm-bindgen -CommandType Application).Source
        }
        $tree = cargo tree --locked --offline -p stemproof-wasm --target $target --depth 1 --prefix none
        if ($LASTEXITCODE -or $tree -cnotcontains 'wasm-bindgen v0.2.130') {
            throw 'Expected wasm-bindgen crate 0.2.130 in the locked WASM tree'
        }
        $version = & $tool --version
        if ($LASTEXITCODE -or $version -cne 'wasm-bindgen 0.2.130') {
            throw 'Install wasm-bindgen CLI 0.2.130 per docs/build/toolchain.md'
        }
    }

    $out = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    # Rust embeds absolute source paths in panic locations, including registry dependencies.
    # Scope remapping to the verifier. Stellar CLI supplies the deployed contract flags.
    $cargoHome = if ($env:CARGO_HOME) { (Resolve-Path $env:CARGO_HOME).Path } else { Join-Path $HOME '.cargo' }
    $flags = @("--remap-path-prefix=$PWD=/stemproof", "--remap-path-prefix=$cargoHome=/cargo")
    if ($previousFlags) { $flags = @($previousFlags) + $flags }
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]31
    if ($buildCli) {
        # Deterministic COFF timestamps and CodeView IDs for the Windows MSVC kit.
        cargo rustc --locked --offline --release -p stemproof-cli --bin stemproof --target-dir $out -- -C link-arg=/Brepro
        if ($LASTEXITCODE) { throw 'Native verifier build failed' }
        New-Item -ItemType Directory -Path dist -Force | Out-Null
        Copy-Item -LiteralPath "$out/release/stemproof.exe" -Destination dist/stemproof.exe -Force
    }
    if ($buildWasm) {
        cargo build --locked --offline --release -p stemproof-wasm --target $target --target-dir $out
        if ($LASTEXITCODE) { throw 'Browser verifier build failed' }
        & $tool "$out/$target/release/stemproof_wasm.wasm" --target web --out-dir generated --out-name stemproof --typescript --remove-name-section --remove-producers-section
        if ($LASTEXITCODE) { throw 'Binding generation failed' }
        foreach ($file in 'stemproof.js','stemproof.d.ts','stemproof_bg.wasm','stemproof_bg.wasm.d.ts') {
            if (!(Get-Item -LiteralPath "generated/$file").Length) { throw "Missing $file" }
        }
    }
    $hashPaths = @()
    if ($buildCli) { $hashPaths += 'dist/stemproof.exe' }
    if ($buildWasm) { $hashPaths += 'generated/stemproof_bg.wasm' }
    Get-FileHash $hashPaths
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
    Pop-Location
}
