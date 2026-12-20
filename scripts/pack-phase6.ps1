# Windows x64 rehearsal only. Keep trust inputs separate from the media and tools.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..'
$base = Join-Path $root 'dist/phase6'
$stage = Join-Path $base ([guid]::NewGuid().ToString())
$kit = Join-Path $stage 'kit'
$trust = Join-Path $stage 'trust'
New-Item -ItemType Directory -Force "$kit/masters",$trust | Out-Null
foreach ($line in Get-Content "$root/dist/SHA256SUMS") {
    if ($line -cnotmatch '^([a-f0-9]{64})  (verifier\.html|studio-offline\.html|stemproof\.exe)$') {
        throw 'Unexpected build manifest. Run pnpm build first.'
    }
    $source = Join-Path "$root/dist" $Matches[2]
    if ((Get-FileHash -LiteralPath $source).Hash -ne $Matches[1]) { throw "Rebuild $source" }
    Copy-Item -LiteralPath $source -Destination $kit
}
Copy-Item -LiteralPath "$root/dist/SHA256SUMS","$root/scripts/rehearse-phase6.ps1",
    "$root/fixtures/receipts/upstream/LICENSE","$root/packages/ui/src/inter-tight-LICENSE",
    "$root/packages/ui/src/plex-mono-LICENSE.txt","$root/docs/acceptance/phase6-review.md" -Destination $kit
Copy-Item "$root/packages/ui/src/fonts/*-OFL.txt" -Destination $kit
$index = Get-Content "$root/fixtures/index.json" -Raw | ConvertFrom-Json
foreach ($path in 'masters/a.wav','masters/recut.wav','briefs/a.json','trust/policy.json','trust/validators.toml') {
    $item = @($index.artifacts | Where-Object path -CEQ $path)
    $source = Join-Path "$root/fixtures" $path
    if ($item.Count -ne 1 -or (Get-FileHash -LiteralPath $source).Hash -ne $item[0].sha256) {
        throw "Fixture checksum mismatch for $path"
    }
    $destination = if ($path.StartsWith('masters/')) { "$kit/masters" } else { $trust }
    Copy-Item -LiteralPath $source -Destination $destination
}
$mediaZip = Join-Path $base 'StemProof-Review.zip'
$trustZip = Join-Path $base 'StemProof-Inputs.zip'
Compress-Archive -Path "$kit/*" -DestinationPath $mediaZip -Force
Compress-Archive -Path $trust -DestinationPath $trustZip -Force
Expand-Archive $mediaZip "$stage/replay"
Expand-Archive $trustZip "$stage/replay" -Force
Push-Location "$stage/replay"
try {
    & ./rehearse-phase6.ps1 | Set-Content "$base/local-review.json" -Encoding utf8
} finally { Pop-Location }
Get-FileHash -LiteralPath $mediaZip,$trustZip | Format-List Hash,Path
