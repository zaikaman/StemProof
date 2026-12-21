[CmdletBinding()]
param([string]$Directory="$PSScriptRoot/../dist/product")
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Directory).Path
$items=Get-ChildItem -LiteralPath $root -Recurse -File -Force
$secrets=Get-ChildItem Env: | Where-Object { $_.Name -match '(SECRET|TOKEN|PASSWORD|PRIVATE_KEY|WALLET_SEED|AI_API_KEY)$' -and $_.Value.Length -ge 12 }
$expected=@('stemproof.exe','studio-offline.html','verifier.html')
$lines=Get-Content "$root/offline/SHA256SUMS"
if($lines.Count -ne 3){throw 'Incomplete offline checksums'}
foreach($name in $expected){
    $hash=(Get-FileHash "$root/offline/$name").Hash.ToLowerInvariant()
    if((Get-FileHash "$root/studio/downloads/$name").Hash -ne $hash){throw "Published copy mismatch $name"}
    if($lines -cnotcontains "$hash  $name"){throw "Checksum mismatch $name"}
}
if((Get-FileHash "$root/studio/downloads/SHA256SUMS").Hash -ne (Get-FileHash "$root/offline/SHA256SUMS").Hash){throw 'Published manifest mismatch'}
$inventory=foreach($item in $items){
    $relative=[IO.Path]::GetRelativePath($root,$item.FullName).Replace('\','/')
    if($item.LinkType -or $relative -match '(^|/)(\.env|wallets/|keys/|recovery/)|\.(log|map|pem|seed|key|sqlite|private\.json|stpr)$'){throw "Unexpected asset $relative"}
    $data=[Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($item.FullName))
    if($data -cmatch '(?<![A-Z2-7])S[A-Z2-7]{55}(?![A-Z2-7])|-----BEGIN [A-Z ]*PRIVATE KEY-----|"ciphertext"\s*:|"schema"\s*:\s*"stemproof/(key|recovery)/|sourceMappingURL=|STEMPROOF_(BYPASS|SKIP)|(?:bypass|skip)Verification\s*[:=]\s*true'){throw "Sensitive data, source map or bypass in $relative"}
    foreach($secret in $secrets){if($data.Contains($secret.Value)){throw "Environment value in $relative"}}
    if($relative -match '(^offline/|^studio/downloads/).*\.html$'){
        if(!$data.Contains("connect-src 'none'") -or !$data.Contains("default-src 'none'") -or
            $data -match '(fetch|importScripts)\s*\(\s*["'']https?:|<(script|link)\s+[^>]*(src|href)=["'']https?:'){throw "Network dependency in $relative"}
        $start=$data.IndexOf('<script>')+8
        $script=$data.Substring($start,$data.LastIndexOf('</script>')-$start)
        $digest=[Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($script)))
        if(!$data.Contains("'sha256-$digest'")){throw "Script hash mismatch $relative"}
    }
    [pscustomobject]@{path=$relative;bytes=$item.Length;sha256=(Get-FileHash $item.FullName).Hash.ToLowerInvariant()}
}
$inventory | Sort-Object path | ConvertTo-Json | Set-Content -Encoding utf8NoBOM "$root/../inventory.json"
Write-Host "Scanned $($inventory.Count) assets."
