[CmdletBinding()]
param(
    [string]$Context='.',
    [string[]]$CacheFrom=@(),
    [string[]]$CacheTo=@()
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$id='stemproof-check-'+[guid]::NewGuid().ToString('N')
$profile=(Get-Content fixtures/trust/deployment.json -Raw|ConvertFrom-Json).profile
$cacheFromSpec = ($CacheFrom -join ',').Trim()
$cacheToSpec = ($CacheTo -join ',').Trim()
if ($cacheFromSpec -or $cacheToSpec) {
    $buildArgs = @('buildx','build','--load','--platform','linux/amd64','-t',$id,'-f',"$Context/apps/receipt-service/Dockerfile")
    if ($cacheFromSpec) { $buildArgs += @('--cache-from',$cacheFromSpec) }
    if ($cacheToSpec) { $buildArgs += @('--cache-to',$cacheToSpec) }
    $buildArgs += $Context
    docker @buildArgs
} else {
    docker build --platform linux/amd64 -t $id -f "$Context/apps/receipt-service/Dockerfile" $Context
}
try {
    docker run -d --network none --name $id --read-only --tmpfs /tmp --mount type=volume,destination=/data --health-interval=2s --health-start-period=1s --env "RECEIPT_PROFILE=$profile" --env RECEIPT_ORIGINS=http://127.0.0.1:5173 $id
    try {
        foreach($phase in 'startup','restart'){
            if($phase -eq 'restart'){docker restart $id}
            $ready=$false
            for($i=0;$i -lt 40;$i++){
                Start-Sleep -Seconds 1
                $status=docker inspect -f '{{.State.Health.Status}}' $id
                if($status -eq 'healthy'){$ready=$true;break}
            }
            if(!$ready){docker logs $id;throw "Collector $phase failed"}
            Write-Host "Collector $phase healthy with egress disabled"
        }
    } finally { docker rm -fv $id }
} finally { docker image rm $id }
