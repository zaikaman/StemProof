[CmdletBinding()]
param([string]$NetworkProfile)
$ErrorActionPreference = 'Stop'
# Local epoch identifier. Re-enrol the profile and trust snapshot after a reset.
if (![string]::Equals($NetworkProfile, 'testnet-p30-20261218-v2-1', [StringComparison]::Ordinal)) { throw 'Unknown or non-testnet profile' }
$uri = 'https://soroban-testnet.stellar.org'
$reply = Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json' `
    -TimeoutSec 10 -MaximumRedirection 0 `
    -Body '{"jsonrpc":"2.0","method":"getNetwork","id":1}'
if ($reply -is [array] -or $reply.jsonrpc -isnot [string] -or $reply.jsonrpc -cne '2.0' -or
    ($reply.id -isnot [int] -and $reply.id -isnot [long]) -or $reply.id -ne 1 -or
    $null -ne $reply.error -or $reply.result -is [array] -or
    $reply.result.passphrase -isnot [string] -or
    ![string]::Equals($reply.result.passphrase, 'Test SDF Network ; September 2015', [StringComparison]::Ordinal) -or
    ($reply.result.protocolVersion -isnot [int] -and $reply.result.protocolVersion -isnot [long]) -or
    $reply.result.protocolVersion -ne 30) {
    throw 'RPC did not confirm the configured Protocol 30 testnet'
}
$uri
