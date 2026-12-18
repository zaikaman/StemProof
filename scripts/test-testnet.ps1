[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."

function Stop-PilotSetup([string]$Reason) {
    [Console]::Error.WriteLine("Testnet prerequisites missing. $Reason")
    exit 2
}

# Check deployment, explicit approval and separate session files before even
# checking the network. The operator runner uses dedicated local CLI keys.
$deployment = Get-Content -LiteralPath fixtures/trust/deployment.json -Raw | ConvertFrom-Json
if ($env:STEMPROOF_TEST_WALLET_APPROVED -cne 'yes' -or
    $env:STEMPROOF_FRESH_KEYS -cne 'confirmed' -or
    $env:STEMPROOF_PROFILE -cne 'testnet-p30-20261218-v2-1' -or
    $env:STELLAR_RPC_URL -cne 'https://soroban-testnet.stellar.org' -or
    $env:STEMPROOF_CHECKOUT -cne $deployment.checkout -or
    !$env:STEMPROOF_PILOT_DIR -or
    $env:STEMPROOF_TX_HASH) {
    Stop-PilotSetup 'Confirm fresh keys, approved wallet, testnet deployment and local run name. See apps/workspace-service/README.md.'
}
$port=$env:PGTESTPORT
if ($port -notmatch '^\d{4,5}$' -or $env:STEMPROOF_PILOT_DIR -notmatch '^[A-Za-z0-9-]{1,48}$') {
    Stop-PilotSetup 'Supply a disposable PostgreSQL port and a unique local run name.'
}
& ./scripts/assert-testnet.ps1 -NetworkProfile $env:STEMPROOF_PROFILE
& ./scripts/build-bindings.ps1
node apps/workspace-service/test/marketplace.live.mjs $port --settle $env:STEMPROOF_PILOT_DIR
exit $LASTEXITCODE
