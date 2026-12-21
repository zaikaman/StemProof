$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/.."
if ($env:VITE_RECEIPT_ORIGIN) { throw 'Unset VITE_RECEIPT_ORIGIN before packaging the offline demo.' }
./scripts/build.ps1
$notices = "target/notices-$([guid]::NewGuid())"
./scripts/licenses.ps1 -Destination $notices
[IO.Directory]::CreateDirectory("$PWD/demo") | Out-Null
Compress-Archive -Path "$notices/*" -DestinationPath demo/notices.zip -Force
node scripts/package-demo.mjs
