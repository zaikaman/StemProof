[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Origin,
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
$uri = [Uri]$Origin
if (!$uri.IsAbsoluteUri -or $Origin -cne $uri.GetLeftPart([UriPartial]::Authority) -or $uri.UserInfo -or
    ($uri.Scheme -ne 'https' -and !($uri.Scheme -eq 'http' -and $uri.IsLoopback))) {
    throw 'Supply the exact HTTPS WebAuthn origin without a trailing slash or path.'
}
$relyingParty = ConvertTo-Json -Compress -InputObject @(
    foreach ($value in $uri.Host, $Origin) {
        [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($value))).ToLowerInvariant()
    }
)
stellar contract build --locked --optimize --manifest-path contracts/smart-account/Cargo.toml --out-dir target/smart-account
$pin = Select-String -Path packages/stellar/src/smartAccountTx.ts -Pattern "SMART_ACCOUNT_WASM_HASH =" -Context 0,1
if (!$pin -or $pin.Context.PostContext[0] -notmatch (Get-FileHash $wasm).Hash) { throw 'Unreviewed account WASM hash' }

$padded = $CredentialIdBase64Url.Replace('-', '+').Replace('_', '/')
switch ($padded.Length % 4) { 2 { $padded += '==' } 3 { $padded += '=' } }
$credHex = ([System.Convert]::FromBase64String($padded) | ForEach-Object { $_.ToString('x2') }) -join ''

$allowedJson = ConvertTo-Json -InputObject $AllowedContracts -Compress
$budgetsJson = ConvertTo-Json -InputObject @(, @($AssetContractId, @{
    cap = $BudgetCapUnits; spent = '0'; max_per_order = $MaxPerOrderUnits
})) -Compress -Depth 5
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
    --relying_party $relyingParty `
    --budgets $budgetsJson

Write-Output $deployed
