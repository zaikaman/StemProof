[CmdletBinding()]
param([ValidateSet('all','core','journey')]
      [string]$Suite = 'all')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
if ($Suite -in 'all','core') {
    node "$PSScriptRoot/config.test.mjs"
    if ($LASTEXITCODE) { throw 'Invalid startup checks' }
    node --test "$PSScriptRoot/test/studioSync.test.ts" "$PSScriptRoot/test/supervisor.test.ts" "$PSScriptRoot/test/webhooks.test.mjs"
    if ($LASTEXITCODE) { throw 'Workspace sync checks failed' }
    pnpm --filter @stemproof/studio build
    if ($LASTEXITCODE) { throw 'Studio build failed' }
    node "$PSScriptRoot/test/studioBrowser.mjs"
    if ($LASTEXITCODE) { throw 'Workspace restore checks failed' }
}
$token=[guid]::NewGuid().ToString('N')
$name="stemproof-test-$token"
$image='rustfs/rustfs@sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c'
$pgImage='postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325'
$container=$null
$objectStore=$null
$pgPull=Start-Process docker -ArgumentList 'pull',$pgImage -NoNewWindow -PassThru
$s3Pull=Start-Process docker -ArgumentList 'pull',$image -NoNewWindow -PassThru
$pgPull.WaitForExit()
$s3Pull.WaitForExit()
if ($pgPull.ExitCode -or $s3Pull.ExitCode) { throw 'Cannot pull disposable service images' }
$container=docker run -d --rm --name $name -p 127.0.0.1::5432 -e "POSTGRES_PASSWORD=$token" $pgImage
if ($LASTEXITCODE) { throw 'Cannot launch disposable PostgreSQL' }
try {
    $objectStore=docker run -d --rm -p 127.0.0.1::9000 -e RUSTFS_ACCESS_KEY=reviewtest -e "RUSTFS_SECRET_KEY=$token" $image
    if ($LASTEXITCODE) { throw 'Cannot launch disposable object storage' }
    $port=(docker port $container 5432/tcp).Split(':')[-1]
    if ($LASTEXITCODE -or -not $port){throw 'Cannot inspect disposable PostgreSQL port'}
    $s3Port=(docker port $objectStore 9000/tcp).Split(':')[-1]
    if ($LASTEXITCODE -or -not $s3Port) { throw 'Cannot inspect disposable object storage port' }
    for ($i=0; $i -lt 200; $i++){
        docker exec $container pg_isready -h 127.0.0.1 -U postgres | Out-Null
        if (!$LASTEXITCODE){break}
        Start-Sleep -Milliseconds 150
    }
    if ($LASTEXITCODE){throw 'Test database unavailable'}
    $env:PGTESTPASSWORD=$token
    node "$PSScriptRoot/test/marketplace.live.mjs" $port --docker --check --s3-port $s3Port
    if ($LASTEXITCODE){throw 'Catalog tests failed'}
    node "$PSScriptRoot/test/hosted-receipts.test.ts" $port $token
    if ($LASTEXITCODE){throw 'Hosted receipt checks failed'}
}finally{
    if ($objectStore) { docker stop $objectStore | Out-Null }
    if ($container) { docker stop $container | Out-Null }
}
