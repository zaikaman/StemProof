[CmdletBinding()]
param([ValidateSet('all','core','journey','journey-automatic')]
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
    "create role stemproof_signer login password '$token';" | docker exec -i $container psql -U postgres -v ON_ERROR_STOP=1
    if ($LASTEXITCODE) { throw 'Cannot create disposable reader' }
    if ($Suite -in 'all','core') {
        docker exec $container createdb -U postgres migration_test
        if ($LASTEXITCODE) { throw 'Cannot create disposable migration database' }
        node "$PSScriptRoot/test/migration.test.mjs" $port $token
        if ($LASTEXITCODE) { throw 'Wallet migration checks failed' }
        node "$PSScriptRoot/test.mjs" $port $token
        if ($LASTEXITCODE){throw 'Workspace service integration checks failed'}
        node "$PSScriptRoot/test/collaboration.test.ts" $port $token
        if ($LASTEXITCODE){throw 'Collaboration checks failed'}
        node "$PSScriptRoot/test/deliveries.test.ts" $port $token
        if ($LASTEXITCODE){throw 'Delivery checks failed'}
        node "$PSScriptRoot/test/enrollment.test.ts" $port $token
        if ($LASTEXITCODE){throw 'Managed enrollment checks failed'}
        node "$PSScriptRoot/test/automatic.test.ts" $port $token
        if ($LASTEXITCODE){throw 'Automatic authority checks failed'}
    }
    if ($Suite -in 'all','journey') {
        node "$PSScriptRoot/test/journey.test.ts" $port $token
        if ($LASTEXITCODE){throw 'Browser collaboration checks failed'}
    }
    if ($Suite -in 'all','journey-automatic') {
        node "$PSScriptRoot/test/journey.test.ts" $port $token automatic
        if ($LASTEXITCODE){throw 'Automatic checkout review failed'}
    }
}finally{
    docker stop $container | Out-Null
}
