[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RootPasskeyHex,
    [Parameter(Mandatory)][string]$CredentialIdBase64Url,
    [Parameter(Mandatory)][string]$CampaignIdHex,
    [Parameter(Mandatory)][int64]$ExpiresAtUtc,
    [Parameter(Mandatory)][string]$AssetContractId,
    [Parameter(Mandatory)][string]$BudgetCapUnits,
    [Parameter(Mandatory)][string]$MaxPerOrderUnits,
    [Parameter(Mandatory)][string[]]$AllowedContracts,
    [string]$SourceIdentity = 'stemproof-arrangement-20261219',
    [string]$RpcUrl = 'https://soroban-testnet.stellar.org',
    [string]$NetworkPassphrase = 'Test SDF Network ; September 2015'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"

if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') {
    throw 'Require Stellar CLI 30.0.1'
}
if ($NetworkPassphrase -ne 'Test SDF Network ; September 2015') {
    throw 'scripts/deploy-smart-account.ps1 is restricted to Stellar Testnet.'
}
if ($RootPasskeyHex -notmatch '^04[a-fA-F0-9]{128}$') {
    throw 'RootPasskeyHex must be a 65-byte uncompressed SEC1 secp256r1 key (130 hex chars starting with 04).'
}
if ($CampaignIdHex -notmatch '^[a-fA-F0-9]{64}$') {
    throw 'CampaignIdHex must be 64 hex chars.'
}

$wasm = 'target/smart-account/stemproof_smart_account.wasm'
if (-not (Test-Path $wasm)) {
    stellar contract build --locked --optimize --manifest-path contracts/smart-account/Cargo.toml --out-dir target/smart-account
}

$padded = $CredentialIdBase64Url.Replace('-', '+').Replace('_', '/')
switch ($padded.Length % 4) { 2 { $padded += '==' } 3 { $padded += '=' } }
$credHex = ([System.Convert]::FromBase64String($padded) | ForEach-Object { $_.ToString('x2') }) -join ''

$allowedJson = ($AllowedContracts | ConvertTo-Json -Compress)
if ($AllowedContracts.Count -eq 1) { $allowedJson = "[$allowedJson]" }
$budgetsJson = "[[\"$AssetContractId\",{\"cap\":\"$BudgetCapUnits\",\"spent\":\"0\",\"max_per_order\":\"$MaxPerOrderUnits\"}]]"

$deployed = stellar contract deploy `
    --wasm $wasm `
    --source $SourceIdentity `
    --rpc-url $RpcUrl `
    --network-passphrase $NetworkPassphrase `
    -- `
    --root_passkey $RootPasskeyHex `
    --credential_id $credHex `
    --campaign_id $CampaignIdHex `
    --expires_at $ExpiresAtUtc `
    --allowed_contracts $allowedJson `
    --budgets $budgetsJson

Write-Output $deployed
