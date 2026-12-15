[CmdletBinding()]
param([switch]$NoOpen,[switch]$Check,[ValidateRange(1024,65535)][int]$Port=5173)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
& pwsh -NoProfile -File scripts/build.ps1
$mode=if($Check){'check'}elseif($NoOpen){'serve'}else{'open'}
node scripts/preview.mjs $mode $Port
