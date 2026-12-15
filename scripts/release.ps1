[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Set-Location "$PSScriptRoot/.."
if((git branch --show-current) -cne 'main'){throw 'Release builds require main'}
& pwsh -NoProfile -File scripts/build.ps1
$revision=git rev-parse HEAD
$version=(Get-Content Cargo.toml|Select-String '^version = "([^"]+)"').Matches.Groups[1].Value
$tag="stemproof-$version-$($revision.Substring(0,8))"
$root=(New-Item -ItemType Directory -Path "dist/release-$([guid]::NewGuid())").FullName
./scripts/licenses.ps1 -Destination "$root/licenses"
$source=foreach($path in (git ls-files --cached --others --exclude-standard | Sort-Object -Unique)){
    if((Test-Path -LiteralPath $path -PathType Leaf) -and $path -match '^(apps/|crates/|contracts/|packages/|third-party/|fixtures/|scripts/|tests/|[^/]+\.(json|yaml|toml|lock|ts|md)$|\.npmrc$)'){
        (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()+'  '+$path
    }
}
$source | Set-Content "$root/source.sha256" -Encoding utf8NoBOM
$build=[ordered]@{base=$revision;modified=[bool](git status --porcelain);version=$version;network='testnet'
  sourceSha256=(Get-FileHash "$root/source.sha256").Hash;utc=(Get-Date -AsUTC -Format o);rust=(rustc --version);node=(node -v);pnpm=(pnpm -v)
  status='Local candidate only. External release pending.'}
$build|ConvertTo-Json|Set-Content "$root/build.json"
Copy-Item dist/inventory.json "$root/deployment.json"
$groups=[ordered]@{
    studio=@('dist/product/studio')
    offline=@('dist/product/offline/verifier.html','dist/product/offline/studio-offline.html')
    cli=@('dist/product/offline/stemproof.exe')
    contract=@('dist/product/contract')
    examples=@('fixtures/audio','fixtures/masters','fixtures/tampered','fixtures/index.json','fixtures/receipts/a/proof.json','fixtures/receipts/b/proof.json')
    inputs=@('fixtures/briefs','fixtures/trust/policy.json','fixtures/trust/validators.toml','fixtures/trust/deployment.json')
}
foreach($group in $groups.Keys){
    $stage=(New-Item -ItemType Directory "$root/$group").FullName
    foreach($path in $groups[$group]){
        if($path.StartsWith('fixtures/')){
            $list=Get-Content fixtures/index.json -Raw|ConvertFrom-Json
            $allow=@($list.files.path)+@($list.artifacts.path)+@('audio/README.md','index.json')
            foreach($relative in $allow){
                $file="fixtures/$relative"
                if($file -eq $path -or $file.StartsWith($path+'/')){
                    [IO.Directory]::CreateDirectory((Split-Path "$stage/$relative"))|Out-Null
                    Copy-Item -LiteralPath $file -Destination "$stage/$relative"
                }
            }
        } else {Copy-Item -LiteralPath $path -Destination $stage -Recurse}
    }
    Copy-Item "$root/licenses","$root/build.json" $stage -Recurse
    $hashes=foreach($file in Get-ChildItem $stage -Recurse -File -Force|Sort-Object FullName){
        (Get-FileHash $file.FullName).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetRelativePath($stage,$file.FullName).Replace('\','/')
    }
    $hashes|Set-Content "$stage/SHA256SUMS" -Encoding utf8NoBOM
    $archive="$root/$tag-$group.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($stage,$archive)
    $zip=[IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach($line in $hashes){
            $entry=$zip.GetEntry($line.Substring(66))
            $stream=$entry.Open()
            try {if((Get-FileHash -InputStream $stream).Hash -ne $line.Substring(0,64)){throw 'Archive mismatch'}}
            finally {$stream.Dispose()}
        }
    } finally {$zip.Dispose()}
}
Get-ChildItem -Path "$root/*.zip","$root/*.json","$root/source.sha256" -File|Sort-Object Name|ForEach-Object {
    (Get-FileHash $_.FullName).Hash.ToLowerInvariant()+'  '+$_.Name
} | Set-Content "$root/SHA256SUMS" -Encoding utf8NoBOM
Write-Host "Local candidate $root"
Get-Content "$root/SHA256SUMS"
