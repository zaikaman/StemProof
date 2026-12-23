# Both targets must use the exact same dependency graph and edition verifier.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/.."
try {
    node scripts/protocol-limits.mjs --check
    if ($LASTEXITCODE) { throw 'Regenerate protocol limits' }
    $tool = Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin/wasm-bindgen.exe'
    if (!(Test-Path -LiteralPath $tool)) {
        $tool = (Get-Command wasm-bindgen -CommandType Application).Source
    }
    $target = 'wasm32-unknown-unknown'
    $tree = cargo tree --locked --offline -p stemproof-wasm --target $target --depth 1 --prefix none
    if ($LASTEXITCODE -or $tree -cnotcontains 'wasm-bindgen v0.2.130') {
        throw 'Expected wasm-bindgen crate 0.2.130 in the locked WASM tree'
    }
    $version = & $tool --version
    if ($LASTEXITCODE -or $version -cne 'wasm-bindgen 0.2.130') {
        throw 'Install wasm-bindgen CLI 0.2.130 per docs/build/toolchain.md'
    }

    $out = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    # Deterministic COFF timestamps and CodeView IDs for the Windows MSVC kit.
    cargo rustc --locked --offline --release -p stemproof-cli --bin stemproof --target-dir $out -- -C link-arg=/Brepro
    if ($LASTEXITCODE) { throw 'Native verifier build failed' }
    cargo build --locked --offline --release -p stemproof-wasm --target $target --target-dir $out
    if ($LASTEXITCODE) { throw 'Browser verifier build failed' }

    & $tool "$out/$target/release/stemproof_wasm.wasm" --target web --out-dir generated --out-name stemproof --typescript
    if ($LASTEXITCODE) { throw 'Binding generation failed' }
    foreach ($file in 'stemproof.js','stemproof.d.ts','stemproof_bg.wasm','stemproof_bg.wasm.d.ts') {
        if (!(Get-Item -LiteralPath "generated/$file").Length) { throw "Missing $file" }
    }
    New-Item -ItemType Directory -Path dist -Force | Out-Null
    Copy-Item -LiteralPath "$out/release/stemproof.exe" -Destination dist/stemproof.exe -Force
    Get-FileHash dist/stemproof.exe,generated/stemproof_bg.wasm
} finally {
    Pop-Location
}
