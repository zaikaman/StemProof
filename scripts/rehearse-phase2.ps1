# Run from the root of the extracted Windows kit with separately obtained trust inputs.
[CmdletBinding()]
param(
    [string]$Verifier='./stemproof.exe',
    [string]$Trust='./trust',
    [string]$Fixtures='./fixtures'
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$policy=@('--policy',"$Trust/policy.json",'--validators',"$Trust/validators.toml")
function Test-PhaseTwoResult($Arguments,$Code,$Check,$Reason,$Purchase){
    $text=& $Verifier @Arguments @policy --json
    $observed=$LASTEXITCODE
    $report=$text | ConvertFrom-Json
    Write-Output "$($Arguments -join ' ') -> $observed $text"
    if ($Purchase -and $report.schema -cne 'stemproof/review/1') {throw 'Expected a WAV review with transaction evidence'}
    if ($report.schema -ceq 'stemproof/review/1') {
        if ($observed -ne $Code) {throw "Unexpected exit $observed"}
        $expected=$Reason.Split(':')
        foreach ($field in 'structure','audio','recognition','signatures','scope','settlement') {
            $findings=@($report.findings | Where-Object check -CEQ $field)
            if (!$findings.Count) {throw "No $field findings"}
            if ($field -eq $Check -and $Reason -ne 'PASS') {
                $match=@($findings | Where-Object reason -CEQ $expected[0])
                if (!$match.Count -or $match[0].status -cne 'fail') {throw "Expected $Reason"}
                if ($expected[0] -eq 'PCM_MISMATCH' -and
                    ($match[0].actual.frame -ne [int]$expected[1] -or $match[0].actual.channel -ne [int]$expected[2])) {
                    throw 'Unexpected sample position'
                }
            } elseif (@($findings | Where-Object status -CNE 'pass').Count) {throw "Unexpected $field"}
        }
        $payments=$report.context.transfers
        if ($Purchase) {
            if ($report.context.txHash -cne $Purchase.transactionHash -or
                $report.context.ledger -ne $Purchase.ledger -or
                ($payments.payee -join ',') -cne ($Purchase.transfers.payee -join ',') -or
                ($payments.stroops -join ',') -cne ($Purchase.transfers.stroops -join ',')) {
                throw 'WAV settlement differs from the independently verified purchase'
            }
            if ($Reason -eq 'CAMPAIGN_MISMATCH') {
                $slots = @($report.findings | Where-Object {
                    $_.check -ceq 'scope' -and $_.reason -ceq $Reason -and $_.status -ceq 'fail'
                } | ForEach-Object target | Sort-Object)
                if (($slots -join ',') -cne 'slot:0,slot:1,slot:2') {throw 'Expected a mismatch for every grant'}
            }
        }
        if ($Check -eq 'settlement' -and $Reason -ne 'PASS') {
            if ($null -ne $payments) {throw 'Unexpected settlement'}
        } elseif ($payments.Count -ne 3 -or ($payments.stroops -join ',') -ne '20000000,30000000,40000000') {
            throw 'Wrong payments'
        }
        return
    }
    # Support the original portable Phase 2 binary and its flat JSON format.
    if ($observed -ne $Code -or $report.$Check -cne $Reason) {throw 'Unexpected finding'}
    if ($Check -ne 'error') {
        foreach($field in 'audio','consent','edition','recognition','scope','settlement'){
            if ($field -ne $Check -and $report.$field -cne 'PASS'){throw "Unexpected $field"}
        }
        if ($report.settlement -eq 'PASS' -and ($report.audit.transfers.Count -ne 3 -or
            ($report.audit.transfers.stroops -join ',') -ne '20000000,30000000,40000000')) {throw 'Wrong payments'}
    }
}
foreach ($slot in 'a','b'){
    $other=if($slot -eq 'a'){'b'}else{'a'}
    $order="$Fixtures/receipts/$slot/order.json"
    $proof="$Fixtures/receipts/$slot/proof.json"
    $audit=& $Verifier proof $order --proof $proof @policy
    $purchase=$audit|ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $purchase.transfers.Count -ne 3) {throw 'Proof failed'}
    Write-Output $audit
    Test-PhaseTwoResult @('proof',$order,'--proof',"$Fixtures/receipts/$other/proof.json") 1 error WRONG_ORDER
    $wav="$Fixtures/masters/$slot.wav"
    Test-PhaseTwoResult @('verify',$wav,'--brief',"$Fixtures/briefs/$slot.json") 0 settlement PASS $purchase
    Test-PhaseTwoResult @('verify',$wav,'--brief',"$Fixtures/briefs/$other.json") 1 scope CAMPAIGN_MISMATCH $purchase
}
Test-PhaseTwoResult @('verify',"$Fixtures/tampered/receipt.wav",'--brief',"$Fixtures/briefs/a.json") 1 settlement WRONG_ORDER
Test-PhaseTwoResult @('verify',"$Fixtures/tampered/sample.wav",'--brief',"$Fixtures/briefs/a.json") 1 audio 'PCM_MISMATCH:1:0'
# Alter copies in a new temporary directory. The CLI must never see a live network.
$temp=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
try {
    $original="$Fixtures/receipts/a/proof.json"
    $order="$Fixtures/receipts/a/order.json"
    $changed=Get-Content $original -Raw | ConvertFrom-Json
    $events=$changed.claims[0].events
    $events[0],$events[1]=$events[1],$events[0]
    $changed | ConvertTo-Json -Depth 16 | Set-Content "$temp/event.json" -Encoding utf8NoBOM
    Test-PhaseTwoResult @('proof',$order,'--proof',"$temp/event.json") 1 error INVALID_PROOF
    $wrong=Get-Content "$Trust/policy.json" -Raw | ConvertFrom-Json
    $wrong.networkPassphrase='Public Global Stellar Network ; September 2015'
    $wrong.nativeSac='CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA'
    $public=if(Test-Path "$Trust/public.toml"){"$Trust/public.toml"}else{"$Fixtures/receipts/upstream/public.toml"}
    $wrong.validatorFileSha256=(Get-FileHash $public).Hash.ToLowerInvariant()
    $wrong | ConvertTo-Json -Depth 16 | Set-Content "$temp/wrong.json" -Encoding utf8NoBOM
    $policy=@('--policy',"$temp/wrong.json",'--validators',$public)
    Test-PhaseTwoResult @('proof',$order,'--proof',$original) 1 error NETWORK_MISMATCH
} finally {
    foreach ($file in 'event.json','wrong.json'){
        $path=Join-Path $temp.FullName $file
        if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path}
    }
    [IO.Directory]::Delete($temp.FullName)
}
# Negative controls deliberately exit 1. All the assertions above passed.
$global:LASTEXITCODE = 0
