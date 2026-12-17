$ErrorActionPreference = 'Stop'
$guard = "$PSScriptRoot/../../scripts/assert-testnet.ps1"
$phrase = 'Test SDF Network ; September 2015'
function Invoke-RestMethod {
    param($Uri,$Body,$Method,$ContentType,$TimeoutSec,$MaximumRedirection)
    if ($Uri -cne 'https://soroban-testnet.stellar.org' -or ($Body | ConvertFrom-Json).method -cne 'getNetwork') { throw 'unexpected request' }
    if ($offline) { throw 'timeout' }
    return $reply
}
$valid = 'testnet-p30-20261218-v2-1'
function Require-Rejection($profile) {
    try { & $guard -NetworkProfile $profile } catch { return }
    throw "accepted $profile"
}
$offline = $false
$reply = @{jsonrpc='2.0'; id=1; result=@{passphrase=$phrase; protocolVersion=30}}
& $guard -NetworkProfile $valid
foreach ($name in 'public','mainnet','testnet','TESTNET-P30-20261218-V2-1',"$valid ", 'testnet-p30-20261216') { Require-Rejection $name }
$reply.result.passphrase = 'Public Global Stellar Network ; September 2015'
Require-Rejection $valid
$reply.result.passphrase = $phrase
foreach ($version in 29,31,'30',$null) {
    $reply.result.protocolVersion = $version
    Require-Rejection $valid
}
$reply.result.protocolVersion = 30
$reply.error = @{code=-1}
Require-Rejection $valid
$reply.Remove('error')
$offline = $true
Require-Rejection $valid
