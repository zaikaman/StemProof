[CmdletBinding()]
param([switch]$NoOpen,[switch]$Check,[ValidateRange(1024,65535)][int]$Port=5173)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
& pwsh -NoProfile -File scripts/build.ps1
if(!$NoOpen -and !$Check){
    foreach($file in 'verifier.html','studio-offline.html'){
        Start-Process -FilePath (Resolve-Path "dist/product/offline/$file").Path
    }
}
Write-Host "Historical testnet examples at http://127.0.0.1:$Port/#examples"
$mode=if($Check){'check'}elseif($NoOpen){'serve'}else{'open'}
node scripts/preview.mjs $mode $Port
