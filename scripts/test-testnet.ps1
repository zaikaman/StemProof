[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."

function Stop-PilotSetup([string]$Reason) {
    [Console]::Error.WriteLine("Testnet prerequisites missing. $Reason")
    exit 2
}

# Check deployment, explicit approval and separate session files before even
# checking the network. The only signing and submission controls are in Studio.
$deployment = Get-Content -LiteralPath fixtures/trust/deployment.json -Raw | ConvertFrom-Json
if ($env:STEMPROOF_TEST_WALLET_APPROVED -cne 'yes' -or
    $env:STEMPROOF_FRESH_KEYS -cne 'confirmed' -or
    $env:STEMPROOF_PROFILE -cne 'testnet-p30-20261215' -or
    $env:STELLAR_RPC_URL -cne 'https://soroban-testnet.stellar.org' -or
    $env:STEMPROOF_CHECKOUT -cne $deployment.checkout -or
    !$env:STEMPROOF_PILOT_DIR -or
    ($env:STEMPROOF_TX_HASH -and $env:STEMPROOF_TX_HASH -cnotmatch '\A[a-f0-9]{64}\z')) {
    Stop-PilotSetup 'Confirm fresh keys, approved wallet, testnet deployment and private pilot directory. See docs/acceptance/us2.md.'
}
foreach ($name in 'negative.json','order.json','policy.json','validators.toml') {
    $file = Join-Path $env:STEMPROOF_PILOT_DIR $name
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { Stop-PilotSetup "Supply $name in the private pilot directory." }
}
& ./scripts/check-tools.ps1
& ./scripts/assert-testnet.ps1 -NetworkProfile $env:STEMPROOF_PROFILE
& ./scripts/build-bindings.ps1
& cargo test --locked --offline -p stemproof-checkout test::atomic_checkout -- --exact | Tee-Object -Variable output | Out-Host
if ($LASTEXITCODE -or $output -cnotcontains 'test test::atomic_checkout ... ok') { throw 'Controlled host rollback test failed or absent.' }
& node --experimental-transform-types tests/live/testnet.mjs
exit $LASTEXITCODE
