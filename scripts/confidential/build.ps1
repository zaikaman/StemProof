# Rebuild the Testnet-only OpenZeppelin fork from pinned source and a locked verifier.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$ProgressPreference = 'SilentlyContinue'
$revision = '9a9aacefd1a1c4fd4f2210abbfd5a8095f1be00b'
$root = Join-Path $PSScriptRoot '../../target/zk-token'
New-Item -ItemType Directory -Path $root -Force | Out-Null
$zip = Join-Path $root 'source.zip'
if (!(Test-Path -LiteralPath $zip)) {
    Invoke-WebRequest "https://codeload.github.com/OpenZeppelin/stellar-contracts/zip/$revision" -OutFile $zip
}
if ((Get-FileHash $zip).Hash -ne '581728E9C1A30F1F1B63E00CE2B6F9D1B0B5428E84E169C53A2F5DE124B28B63') {
    throw 'Unexpected OpenZeppelin archive'
}
$src = Join-Path $root "stellar-contracts-$revision"
Expand-Archive -LiteralPath $zip -DestinationPath $root -Force
$manifest = Join-Path $src 'packages/confidential/Cargo.toml'
$from = 'version = "0.1.1", git = "https://github.com/NethermindEth/rs-soroban-ultrahonk", rev = "1b40928cf90a696bfe7b7f6883690c4e3cac3b98"'
$text = Get-Content -LiteralPath $manifest -Raw
if (!$text.Contains($from)) { throw 'Unexpected verifier dependency' }
$text.Replace($from, 'version = "=0.2.0-beta.1"') | Set-Content -LiteralPath $manifest -Encoding utf8
Copy-Item -LiteralPath "$PSScriptRoot/stellar-contracts.lock" -Destination "$src/Cargo.lock" -Force
$wasmSha256 = '4CFD2301A9B90EC56E52867A5B078A97FDCC2B7201AFC25D5ED8B23CC7A4198E'
$expected = [ordered]@{
    verifier = '7DCB46FF2B6FFE1EAEB2AD9CBDDC0B9F6A3AA267F6FDDBE4EAF9F8A612214766'
    auditor = '617A1CECCD66893CFD4619DAA07F9AA5B61E1E241646D3A778CAADEC75325BAF'
    'compliant-token' = $wasmSha256
}
$oldToolchain = $env:RUSTUP_TOOLCHAIN
$oldPath = $env:PATH
Push-Location $src
try {
    $env:RUSTUP_TOOLCHAIN = '1.93.0'
    if ($IsWindows) { $env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH" }
    if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
    foreach ($part in $expected.Keys) {
        stellar contract build --locked --optimize --package "confidential-$part-example"
        $file = 'target/wasm32v1-none/release/confidential_' + $part.Replace('-', '_') + '_example.wasm'
        if ((Get-FileHash $file).Hash -ne $expected[$part]) { throw "Deployment hash mismatch for $part" }
    }
} finally {
    Pop-Location
    $env:RUSTUP_TOOLCHAIN = $oldToolchain
    $env:PATH = $oldPath
}
Write-Output 'Verified three deployed Testnet contracts.'
