[CmdletBinding()]
param([ValidateSet('all','core','journey')]
      [string]$Suite = 'all')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
if ($Suite -in 'all','core') {
    node "$PSScriptRoot/config.test.mjs"
    if ($LASTEXITCODE) { throw 'Invalid startup checks' }
}
$token=[guid]::NewGuid().ToString('N')
$name="stemproof-test-$token"
$container=docker run -d --rm --name $name -p 127.0.0.1::5432 -e "POSTGRES_PASSWORD=$token" postgres:17-alpine
if ($LASTEXITCODE) { throw 'Cannot launch disposable PostgreSQL' }
try {
    $port=(docker port $container 5432/tcp).Split(':')[-1]
    if ($LASTEXITCODE -or -not $port){throw 'Cannot inspect disposable PostgreSQL port'}
    for ($i=0; $i -lt 200; $i++){
        docker exec $container pg_isready -h 127.0.0.1 -U postgres | Out-Null
        if (!$LASTEXITCODE){break}
        Start-Sleep -Milliseconds 150
    }
    if ($LASTEXITCODE){throw 'Test database unavailable'}
    $env:PGTESTPASSWORD=$token
    node "$PSScriptRoot/test/catalog.live.mjs" $port --docker --check
    if ($LASTEXITCODE){throw 'Catalog tests failed'}
    node "$PSScriptRoot/test/hosted-receipts.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Hosted receipt checks failed'}
}finally{
    docker stop $container | Out-Null
}
