[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]+$')][string]$App,
    [Parameter(Mandatory)][int]$FirstLedger,
    [Parameter(Mandatory)][int]$LastLedger,
    [Parameter(Mandatory)][string]$Expires
)
# Bootstrap only. No existing issuer or workspace configuration may be overwritten.
$ErrorActionPreference = 'Stop'
$access = heroku auth:token 2>$null
if ($LASTEXITCODE -or !$access) { throw 'Sign in with the Heroku CLI.' }
$headers = @{ Authorization="Bearer $access"; Accept='application/vnd.heroku+json; version=3' }
$url = "https://api.heroku.com/apps/$App"
$target = Invoke-RestMethod $url -Headers $headers
$existing = Invoke-RestMethod "$url/config-vars" -Headers $headers
if ($existing.PSObject.Properties.Name.Count -gt 0) { throw 'Use an empty signer app.' }
$endpoint = $target.web_url.TrimEnd('/') + '/sign'
$db = Read-Host 'Dedicated read-only PostgreSQL URL with sslmode=verify-full' -AsSecureString
try {
    $database = [Net.NetworkCredential]::new('', $db).Password
    $uri = [uri]$database
    if ($uri.Scheme -notin 'postgres','postgresql' -or $uri.Query -ne '?sslmode=verify-full' -or
        $uri.UserInfo -notmatch '^stemproof_signer(?:\.[^:]+)?:.+$') { throw 'Invalid signer database URL.' }
    $bundle = node "$PSScriptRoot/new-issuer.mjs" --new-testnet-issuer $endpoint $FirstLedger $LastLedger $Expires |
        ConvertFrom-Json -AsHashtable
    if ($LASTEXITCODE -or !$bundle.AUTHORITY_PKCS8) { throw 'Key generation failed.' }
    $bundle.AUTHORITY_READ_DATABASE = $database
    try {
        $ack = Invoke-RestMethod "$url/config-vars" -Headers $headers -Method Patch -ContentType application/json -Body ($bundle | ConvertTo-Json -Compress)
    } catch { throw 'Provisioning failed. Inspect the signer app before retrying.' }
    if ($ack.AUTHORITY_PKCS8 -cne $bundle.AUTHORITY_PKCS8 -or $ack.WORKSPACE_AUTHORITY -cne $bundle.WORKSPACE_AUTHORITY) {
        throw 'Signer settings did not match.'
    }
    $bundle.WORKSPACE_AUTHORITY
} finally {
    $db.Dispose()
    $bundle = $ack = $database = $uri = $null
}
