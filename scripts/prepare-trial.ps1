[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('a','b')][string]$FolderBrief)
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot/.."
./scripts/check-fixtures.ps1
$root=(New-Item -ItemType Directory -Path ".local/trial-$([guid]::NewGuid())" -Force).FullName
foreach($format in 'Folder','Verifier'){
    $out=New-Item -ItemType Directory -Path "$root/$format"
    $brief=if($format -eq 'Folder'){$FolderBrief}elseif($FolderBrief -eq 'a'){'b'}else{'a'}
    Copy-Item "fixtures/briefs/$brief.json" "$out/client.json"
    Copy-Item fixtures/trust/policy.json,fixtures/trust/validators.toml $out
    foreach($id in (Get-Random -InputObject @('a','b') -Count 2)){
        $name=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(6))
        $path="fixtures/masters/$id.wav"
        if($format -eq 'Verifier'){
            Copy-Item $path "$out/$name.wav"
            continue
        }
        $folder=New-Item -ItemType Directory "$out/$name"
        $wav=[IO.File]::ReadAllBytes("$PWD/$path")
        $start=52+[BitConverter]::ToUInt32($wav,40)
        $json=[Text.Encoding]::UTF8.GetString($wav,$start+10,[BitConverter]::ToUInt32($wav,$start+6))
        $m=$json|ConvertFrom-Json
        [IO.File]::WriteAllText("$folder/signed-record.json",$json)
        foreach($slot in 0..2){
            [IO.File]::WriteAllText("$folder/agreement-$slot.txt",$m.privateTerms[$slot].agreement)
        }
        Copy-Item fixtures/masters/stripped.wav "$folder/master.wav"
        Copy-Item "fixtures/receipts/$id/proof.json" "$folder/receipt.json"
        Copy-Item fixtures/audio/drums.wav,fixtures/audio/bass.wav,fixtures/audio/keys.wav $folder
    }
}
Write-Host "Private paired materials in $root"
