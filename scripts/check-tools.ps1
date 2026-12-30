$ErrorActionPreference = 'Stop'
$bin = Join-Path $env:LOCALAPPDATA 'StemProof/tools/bin'
$env:PATH = "$bin;$env:PATH"
$failures = @()
$env:GOTOOLCHAIN = 'go1.26.12'
if (!(Test-Path "$bin/exnode.exe") -or (Get-FileHash "$bin/exnode.exe").Hash -ne 'D71E8BC57DAFABA1B03349D65DBCF452444E27C06AB58F1AB71CAADE14978C10') {
    $failures += 'Rebuild exnode with Go 1.26.12 per docs/build/toolchain.md'
}
function Check-Version($name, $pattern, $expected, $arguments = @('--version')) {
    try {
        $value = (& $name @arguments | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $value -cnotmatch $pattern) {
            throw "found $value"
        }
        Write-Host "$name OK $($Matches[0].Trim())"
    } catch {
        $script:failures += "Install $name $expected ($_)"
    }
}
Check-Version rustc '(?s)^rustc 1\.93\.0 .*host: x86_64-pc-windows-msvc' '1.93.0 x64 MSVC' @('-vV')
Check-Version cargo '^cargo 1\.93\.0 ' '1.93.0'
Check-Version rustfmt '^rustfmt 1\.8\.0-' 'via rustup component add rustfmt'
Check-Version cargo-clippy '^clippy 0\.1\.93 ' 'via rustup component add clippy'
foreach ($target in 'wasm32v1-none','wasm32-unknown-unknown') {
    Check-Version rustup "(?m)^$target\r?$" "target add $target" @('target','list','--installed')
}
Check-Version node '^v(22\.(1[89]|[2-9]\d)|2[3-9]\.\d+|[3-9]\d\.\d+)\.\d+$' '>=22.18.0'
Check-Version pnpm '^10\.22\.0$' '10.22.0'
Check-Version go '^go version go1\.26\.12 windows/amd64$' '1.26.12' @('version')
Check-Version stellar '^stellar 30\.0\.1( |$)' '30.0.1 before deployment'
Check-Version wasm-bindgen '^wasm-bindgen 0\.2\.130$' '0.2.130'
Check-Version go '(?m)^\s*build\s+vcs.revision=7b575473f051f0f02d80ad35b0f68939426bd3b5\r?$' 'with pinned exnode (see docs/build/toolchain.md)' @('version','-m',"$bin/exnode.exe")
if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
