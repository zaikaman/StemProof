[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Push-Location "$PSScriptRoot/.."
try {
    $index=Get-Content fixtures/index.json -Raw | ConvertFrom-Json
    $entries=@{}
    $total=0
    foreach($entry in ($index.files+$index.artifacts)){
        $path=$entry.path
        if($path -cnotmatch '^[a-z0-9-]+(/[a-z0-9-]+)*\.[a-z0-9]+$' -or $entries.ContainsKey($path)){ throw "Invalid fixture path $path" }
        $item=Get-Item -LiteralPath "fixtures/$path"
        if($item.LinkType -or (Get-FileHash $item.FullName).Hash -ne $entry.sha256){throw "Changed fixture $path"}
        $entries[$path]=$entry.sha256
        $total+=$item.Length
    }
    foreach($path in 'audio/drums.wav','audio/bass.wav','audio/keys.wav','audio/mix.wav','masters/a.stpf','masters/stripped.wav','masters/recut.wav','trust/policy.json','trust/deployment.json','trust/validators.toml','tampered/sample.wav','tampered/receipt.wav','tampered/index.json'){
        if(!$entries.ContainsKey($path)){throw "Missing fixture $path"}
    }
    if(!(Select-String fixtures/audio/README.md -Pattern 'Original deterministic synthesis.*redistribution' -Quiet) -or
       !(Select-String fixtures/receipts/upstream/LICENSE -Pattern 'Apache License' -Quiet)){throw 'Missing attribution'}
    $policy=Get-Content fixtures/trust/policy.json -Raw|ConvertFrom-Json
    if($policy.signers.Count -ne 4 -or ($policy.signers | Where-Object displayLabel -NotLike 'Controlled demo *')){throw 'Unidentified demo participant'}
    foreach($id in 'a','b','recut'){
        $campaign=if($id -eq 'recut'){'a'}else{$id}
        foreach($path in "masters/$id.wav","briefs/$campaign.json","receipts/$campaign/order.json","receipts/$campaign/proof.json","receipts/$campaign/capture.json"){
            if(!$entries.ContainsKey($path)){throw "Missing fixture $path"}
        }
        $wav=[IO.File]::ReadAllBytes("$PWD/fixtures/masters/$id.wav")
        $start=52+[BitConverter]::ToUInt32($wav,40)
        $manifest=[Text.Encoding]::UTF8.GetString($wav,$start+10,[BitConverter]::ToUInt32($wav,$start+6))|ConvertFrom-Json
        $order=Get-Content "fixtures/receipts/$campaign/order.json" -Raw|ConvertFrom-Json
        if($manifest.schema -cne 'stemproof/manifest/2' -or $manifest.edition.transactionHash -ne $order.transactionHash -or $manifest.privateTerms.Count -ne 3){throw 'Order mismatch'}
        foreach($grant in $manifest.privateTerms){
            if($grant.agreement -cnotmatch '^Controlled testnet demonstration\. Permission to publish this synthetic (drums|bass|keys) fixture and its demo agreement,'){throw 'Demo agreement clearance missing'}
        }
        $report=& ./dist/stemproof.exe verify "fixtures/masters/$id.wav" --brief "fixtures/briefs/$campaign.json" --policy fixtures/trust/policy.json --validators fixtures/trust/validators.toml --json | ConvertFrom-Json
        if($report.overall -ne 'pass'){throw "Unverified edition $id"}
    }
    $out=New-TemporaryFile
    try {
        $dir=$out.FullName+'.mutations'
        node scripts/fixtures/mutate.ts $dir
        foreach($name in 'index.json','sample.wav','receipt.wav'){
            if((Get-FileHash "$dir/$name").Hash -ne $entries["tampered/$name"]){throw "Mutation drift $name"}
            Remove-Item -LiteralPath "$dir/$name"
        }
        Remove-Item -LiteralPath $dir
    } finally {Remove-Item -LiteralPath $out.FullName}
    Write-Host "Verified $($entries.Count) files, $total bytes. Controlled testnet pair and signed recut."
} finally { Pop-Location }
