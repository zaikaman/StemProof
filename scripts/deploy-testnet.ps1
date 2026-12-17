# Read-only preflight. Upload and deployment require separate operator approvals.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^G[A-Z2-7]{55}$')][string]$Payer,
      [ValidateSet('upload','constructor')][string]$Stage='upload')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$env:PATH="$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH"
$rpc = & "$PSScriptRoot/assert-testnet.ps1" -NetworkProfile testnet-p30-20261218-v2-1
$asset = stellar contract id asset --asset native --network-passphrase 'Test SDF Network ; September 2015' --rpc-url $rpc
if ($asset -cne 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC') {throw 'Wrong asset'}
node "$PSScriptRoot/fixtures/simulate.mjs" $Payer $Stage $asset $rpc
