$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Push-Location "$PSScriptRoot/.."
try {
    $out=New-Item -ItemType Directory -Path "target/enroll-$([guid]::NewGuid())" -Force
    $policy=Get-Content fixtures/trust/policy.json -Raw|ConvertFrom-Json
    if ($policy.schema -cne 'stemproof/policy/2') {throw 'Expected standing-grant policy'}
    @{schema='stemproof/roster/1';signers=$policy.signers}|ConvertTo-Json -Depth 8|Set-Content "$out/roster.json"
    $policy.schema='stemproof/deployment/1'
    $policy|Select-Object * -ExcludeProperty signers,validatorFileSha256|ConvertTo-Json|Set-Content "$out/deployment.json"
    $brief=Get-Content fixtures/briefs/a.json -Raw|ConvertFrom-Json
    $cli='./dist/stemproof.exe'
    & $cli brief create --campaign $brief.campaignId --recipient $brief.recipientId --label $brief.label --use-code $brief.useCode --use-at $brief.useAt --out "$out/client.json"
    & $cli policy enroll --deployment "$out/deployment.json" --roster "$out/roster.json" --validators fixtures/trust/validators.toml --out "$out/enrolled.json"
    & $cli verify fixtures/masters/a.wav --brief "$out/client.json" --policy "$out/enrolled.json" --validators fixtures/trust/validators.toml --json | ConvertFrom-Json | Select-Object overall
} finally {Pop-Location}
