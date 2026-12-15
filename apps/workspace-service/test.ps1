$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
node "$PSScriptRoot/config.test.mjs"
if ($LASTEXITCODE) { throw 'Invalid startup checks' }
$token=[guid]::NewGuid().ToString('N')
$name="stemproof-test-$token"
$container=docker run -d --rm --name $name -p 127.0.0.1::5432 -e "POSTGRES_PASSWORD=$token" postgres:17-alpine
if ($LASTEXITCODE) { throw 'Cannot launch disposable PostgreSQL' }
try {
    $port=(docker port $container 5432/tcp).Split(':')[-1]
    if ($LASTEXITCODE -or -not $port){throw 'Cannot inspect disposable PostgreSQL port'}
    for ($i=0; $i -lt 60; $i++){
        docker exec $container pg_isready -h 127.0.0.1 -U postgres | Out-Null
        if (!$LASTEXITCODE){break}
        Start-Sleep -Milliseconds 500
    }
    if ($LASTEXITCODE){throw 'Test database unavailable'}
    node "$PSScriptRoot/test.mjs" $port $token
    if ($LASTEXITCODE){throw 'Workspace service integration checks failed'}
    node "$PSScriptRoot/test/collaboration.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Collaboration checks failed'}
    node "$PSScriptRoot/test/deliveries.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Delivery checks failed'}
    node "$PSScriptRoot/test/journey.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Browser collaboration checks failed'}
    node "$PSScriptRoot/test/journey.test.ts" $port $token automatic
    if ($LASTEXITCODE){throw 'Automatic checkout review failed'}
    node "$PSScriptRoot/test/enrollment.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Managed enrollment checks failed'}
    node "$PSScriptRoot/test/automatic.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Automatic authority checks failed'}
}finally{
    docker stop $container | Out-Null
}
