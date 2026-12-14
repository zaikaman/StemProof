[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
cargo build --offline --locked -p stemproof-cli
$base='dist/phase2'
$stage=Join-Path $base ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Force "$stage/kit/fixtures/tampered","$stage/kit/fixtures/receipts","$stage/trust" | Out-Null
Copy-Item target/debug/stemproof.exe,scripts/rehearse-phase2.ps1,fixtures/receipts/upstream/LICENSE "$stage/kit"
Copy-Item fixtures/briefs,fixtures/masters "$stage/kit/fixtures" -Recurse
Copy-Item fixtures/tampered/*.wav "$stage/kit/fixtures/tampered"
Copy-Item fixtures/trust/policy.json,fixtures/trust/validators.toml,fixtures/receipts/upstream/public.toml,fixtures/receipts/upstream/LICENSE "$stage/trust"
foreach($slot in 'a','b'){
    New-Item -ItemType Directory "$stage/kit/fixtures/receipts/$slot" | Out-Null
    Copy-Item "fixtures/receipts/$slot/order.json","fixtures/receipts/$slot/proof.json" "$stage/kit/fixtures/receipts/$slot"
}
Compress-Archive -Path "$stage/kit/*" -DestinationPath "$base/StemProof-Windows-x64.zip" -Force
Compress-Archive -Path "$stage/trust" -DestinationPath "$base/StemProof-testnet-trust.zip" -Force
Expand-Archive "$base/StemProof-Windows-x64.zip" "$stage/replay"
Expand-Archive "$base/StemProof-testnet-trust.zip" "$stage/replay" -Force
Push-Location "$stage/replay"
try { ./rehearse-phase2.ps1 | Tee-Object -FilePath ../replay.log } finally { Pop-Location }
Get-FileHash "$base/*.zip" | Format-List Hash,Path
