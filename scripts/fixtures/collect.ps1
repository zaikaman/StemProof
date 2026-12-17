[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('a','b')][string]$Order,
      [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$TxHash)
$ErrorActionPreference='Stop'
$exe="$env:LOCALAPPDATA/StemProof/tools/bin/exnode.exe"
if ((Get-FileHash $exe).Hash -ne 'D71E8BC57DAFABA1B03349D65DBCF452444E27C06AB58F1AB71CAADE14978C10') {throw 'Unexpected exnode'}
$rpc=& "$PSScriptRoot/../assert-testnet.ps1" -NetworkProfile testnet-p30-20261218-v2-1
$folder="fixtures/receipts/$Order"
$dest="$folder/proof.json"
if (Test-Path $dest) {throw 'Refusing to overwrite saved proof'}
New-Item -Force -ItemType Directory $folder | Out-Null
$temp="$folder/$([guid]::NewGuid()).tmp"
$start=Get-Date
$delay=5
try {
    do {
        & $exe bundle --network testnet --rpc $rpc --invocation "${TxHash}:0" --txset --out $temp
        if (!$LASTEXITCODE) {
            if ((Get-Item $temp).Length -gt 20MB) {throw 'Proof exceeds cap'}
            $b=Get-Content $temp -Raw | ConvertFrom-Json
            if ($b.format -cne 'externalize/bundle/v2' -or $b.network -cne 'Test SDF Network ; September 2015' -or
                !$b.transactions -or !$b.results -or !$b.next_scp -or !$b.next_transactions -or
                $b.claims.Count -ne 1 -or $b.claims[0].kind -cne 'invocation' -or
                $b.claims[0].tx_hash -cne $TxHash -or $b.claims[0].op_index -ne 0) {throw 'Unexpected proof shape'}
            Move-Item -LiteralPath $temp -Destination $dest
            [IO.File]::WriteAllText("$PWD/$dest.sha256",(Get-FileHash $dest).Hash+[char]10)
            Write-Output "Saved unverified evidence in $dest"
            return
        }
        Write-Output "Collection pending. Retrying lookup in $delay seconds."
        Start-Sleep -Seconds $delay
        $delay=[Math]::Min(120,2*$delay)
    } while (((Get-Date)-$start).TotalMinutes -lt 15)
    throw 'Evidence still unavailable. Retry collection only.'
} finally {
    if (Test-Path -LiteralPath $temp) {Remove-Item -LiteralPath $temp}
}
